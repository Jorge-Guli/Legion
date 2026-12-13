import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { extractDeniedActions, extractTextFromRecords } from '../adapters/cli-base.js';
import { extractJsonRecords } from '../adapters/types.js';

export function resolveDefaultDbPath(): string {
  const baseDir =
    process.env.LEGION_DATA_DIR ||
    (process.platform === 'win32'
      ? join(process.env.APPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Roaming'), 'Legion')
      : join(process.env.HOME || '.', '.legion'));
  mkdirSync(baseDir, { recursive: true });
  return join(baseDir, 'legion.db');
}

export function openDatabase(dbPath: string = resolveDefaultDbPath()): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  migrateSchema(db);
  return db;
}

function migrateSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL CHECK (mode IN ('git', 'folder')),
      default_branch TEXT NOT NULL DEFAULT 'main',
      extra_dirs TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Cuentas conectadas (una por CLI/perfil). La columna role es histórica y no se usa.
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      config_dir TEXT,
      base_url TEXT,
      api_key TEXT,
      endpoint_preset TEXT,
      role TEXT NOT NULL DEFAULT 'idle' CHECK (role IN ('architect', 'dev', 'idle')),
      status TEXT NOT NULL CHECK (status IN ('ready', 'working', 'rate_limited', 'error')),
      last_error TEXT,
      favorite INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Conversaciones de un proyecto, con la cuenta/modelo elegidos ahora.
    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      account_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      model TEXT,
      permission_mode TEXT NOT NULL DEFAULT 'auto' CHECK (permission_mode IN ('plan', 'auto', 'bypass')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_sessions_ws ON chat_sessions(workspace_id, created_at);

    -- Id de sesión de cada CLI dentro de una conversación (para --resume al volver a esa cuenta).
    CREATE TABLE IF NOT EXISTS cli_sessions (
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      external_session_id TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (session_id, account_id)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      account_id TEXT,
      model TEXT,
      content TEXT NOT NULL,
      approval TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, created_at);
  `);

  // Columnas agregadas en versiones anteriores a `agents`.
  const agentColumns = new Set(
    (db.prepare('PRAGMA table_info(agents)').all() as Array<{ name: string }>).map((c) => String(c.name))
  );
  if (!agentColumns.has('base_url')) db.exec('ALTER TABLE agents ADD COLUMN base_url TEXT;');
  if (!agentColumns.has('api_key')) db.exec('ALTER TABLE agents ADD COLUMN api_key TEXT;');
  if (!agentColumns.has('endpoint_preset')) db.exec('ALTER TABLE agents ADD COLUMN endpoint_preset TEXT;');

  migrateFromAgentsModel(db);
  migratePermissionModes(db);
  cleanRawCliReplies(db);
  addApprovalColumn(db);
  dropProviderCheck(db);
  addPoolAgentColumn(db);
  replacePoolWithFreeLlmApi(db);
  moveEndpointAccountsToQwen(db);
  addFavoriteToAgents(db);
  addChildSessions(db);
}

const LEGACY_TABLES = [
  'board_messages',
  'swarm_members',
  'swarm_channels',
  'swarms',
  'specialist_sessions',
  'thread_sessions',
  'file_locks',
  'tasks',
  'sessions',
  'messages',
  'threads',
  'specialists',
];

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function columnsOf(db: DatabaseSync, table: string): Set<string> {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => String(c.name)));
}

/**
 * Una sola vez (user_version 2): del modelo de agentes/especialistas/swarm al de cuentas + sesiones.
 * Los hilos pasan a ser sesiones con sus mensajes; las sesiones de CLI se conservan por cuenta.
 * Especialistas, swarm, tareas y locks se descartan.
 */
function migrateFromAgentsModel(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 2) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (tableExists(db, 'threads')) {
      db.exec(`INSERT OR IGNORE INTO chat_sessions (id, workspace_id, title, account_id, model, permission_mode, created_at, updated_at)
        SELECT id, workspace_id, title, NULL, NULL, 'auto', created_at, created_at FROM threads
        WHERE workspace_id IN (SELECT id FROM workspaces);`);
    }

    if (tableExists(db, 'messages')) {
      const hasThread = columnsOf(db, 'messages').has('thread_id');
      // Proyectos con mensajes sin hilo: una sesión "General" para recibirlos.
      const orphanFilter = hasThread ? 'thread_id IS NULL OR thread_id NOT IN (SELECT id FROM chat_sessions)' : '1 = 1';
      const orphanWs = db
        .prepare(`SELECT DISTINCT workspace_id AS ws FROM messages WHERE (${orphanFilter}) AND workspace_id IN (SELECT id FROM workspaces)`)
        .all() as Array<{ ws: string }>;
      const now = new Date().toISOString();
      for (const { ws } of orphanWs) {
        const first = db
          .prepare('SELECT id FROM chat_sessions WHERE workspace_id = ? ORDER BY created_at ASC LIMIT 1')
          .get(ws) as { id: string } | undefined;
        if (!first) {
          db.prepare(
            "INSERT INTO chat_sessions (id, workspace_id, title, account_id, model, permission_mode, created_at, updated_at) VALUES (?, ?, 'General', NULL, NULL, 'auto', ?, ?)"
          ).run(randomUUID(), ws, now, now);
        }
      }
      const sessionExpr = hasThread
        ? `CASE WHEN m.thread_id IN (SELECT id FROM chat_sessions) THEN m.thread_id
             ELSE (SELECT id FROM chat_sessions s WHERE s.workspace_id = m.workspace_id ORDER BY s.created_at ASC LIMIT 1) END`
        : '(SELECT id FROM chat_sessions s WHERE s.workspace_id = m.workspace_id ORDER BY s.created_at ASC LIMIT 1)';
      const hasMeta = columnsOf(db, 'messages').has('metadata_json');
      const accountExpr = hasMeta
        ? "CASE WHEN m.metadata_json IS NOT NULL AND json_valid(m.metadata_json) THEN json_extract(m.metadata_json, '$.accountId') END"
        : 'NULL';
      db.exec(`INSERT OR IGNORE INTO chat_messages (id, session_id, role, account_id, model, content, created_at)
        SELECT m.id, ${sessionExpr},
          CASE WHEN m.from_id = 'human' THEN 'user' WHEN m.type = 'system' THEN 'system' ELSE 'assistant' END,
          ${accountExpr}, NULL, m.content, m.created_at
        FROM messages m
        WHERE m.type IN ('chat', 'reply', 'system') AND m.workspace_id IN (SELECT id FROM workspaces);`);
    }

    if (tableExists(db, 'thread_sessions') && tableExists(db, 'specialists')) {
      db.exec(`INSERT OR IGNORE INTO cli_sessions (session_id, account_id, external_session_id, updated_at)
        SELECT ts.thread_id, sp.account_id, ts.external_session_id, ts.updated_at
        FROM thread_sessions ts JOIN specialists sp ON sp.id = ts.specialist_id
        WHERE ts.external_session_id IS NOT NULL
          AND ts.thread_id IN (SELECT id FROM chat_sessions)
          AND sp.account_id IN (SELECT id FROM agents)
        ORDER BY ts.updated_at DESC;`);
    }

    for (const table of LEGACY_TABLES) db.exec(`DROP TABLE IF EXISTS ${table};`);
    db.exec("UPDATE agents SET status = 'ready', last_error = NULL WHERE status = 'working';");
    db.exec('PRAGMA user_version = 2;');
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/**
 * user_version 4: los permisos pasan de `acceptEdits` a `auto` (acceptEdits bloqueaba los comandos en modo
 * no interactivo), se suma `bypass`, y los proyectos guardan carpetas extra. SQLite no cambia un CHECK con
 * ALTER, así que se recrea la tabla de sesiones.
 */
function migratePermissionModes(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 4) return;
  const ddl = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chat_sessions'").get() as {
    sql: string;
  }).sql;
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    const wsCols = db.prepare('PRAGMA table_info(workspaces)').all() as Array<{ name: string }>;
    if (!wsCols.some((c) => c.name === 'extra_dirs')) {
      db.exec("ALTER TABLE workspaces ADD COLUMN extra_dirs TEXT NOT NULL DEFAULT '[]';");
    }
    if (!ddl.includes("'bypass'")) {
      db.exec(`
        CREATE TABLE chat_sessions_v3 (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          account_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
          model TEXT,
          permission_mode TEXT NOT NULL DEFAULT 'auto' CHECK (permission_mode IN ('plan', 'auto', 'bypass')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO chat_sessions_v3 (id, workspace_id, title, account_id, model, permission_mode, created_at, updated_at)
          SELECT id, workspace_id, title, account_id, model,
            CASE WHEN permission_mode IN ('plan', 'bypass') THEN permission_mode ELSE 'auto' END, created_at, updated_at
          FROM chat_sessions;
        DROP TABLE chat_sessions;
        ALTER TABLE chat_sessions_v3 RENAME TO chat_sessions;
        CREATE INDEX IF NOT EXISTS idx_chat_sessions_ws ON chat_sessions(workspace_id, created_at);
      `);
    }
    db.exec('PRAGMA user_version = 4;');
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/**
 * user_version 5: versiones anteriores guardaban a veces la salida JSON cruda del CLI como respuesta.
 * Se reemplaza por el texto de la respuesta o por un aviso legible (también lo leen otras cuentas al traspasar).
 */
function cleanRawCliReplies(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 5) return;
  const rows = db
    .prepare("SELECT id, content FROM chat_messages WHERE role = 'assistant' AND content LIKE '{%'")
    .all() as Array<{ id: string; content: string }>;
  const update = db.prepare('UPDATE chat_messages SET content = ?, role = ? WHERE id = ?');
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const row of rows) {
      const records = extractJsonRecords(row.content);
      // Solo salidas de CLI (tienen respuesta y datos de la corrida), no un JSON que el modelo respondió a pedido.
      const looksLikeCliOutput = records.some(
        (r) => ('response' in r || 'result' in r) && ['session_id', 'conversation_id', 'num_turns', 'duration_seconds'].some((k) => k in r)
      );
      if (!looksLikeCliOutput) continue;
      const text = extractTextFromRecords(records).trim();
      if (text) {
        update.run(text, 'assistant', row.id);
        continue;
      }
      const denied = extractDeniedActions(records);
      update.run(
        denied.length > 0
          ? `Terminó sin respuesta: el CLI bloqueó ${denied.join(', ')} por permisos.`
          : 'Terminó sin texto de respuesta.',
        'system',
        row.id
      );
    }
    db.exec('PRAGMA user_version = 5;');
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

/** user_version 6: los mensajes pueden llevar un pedido de permiso del CLI (JSON). */
function addApprovalColumn(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 6) return;
  const cols = db.prepare('PRAGMA table_info(chat_messages)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'approval')) db.exec('ALTER TABLE chat_messages ADD COLUMN approval TEXT;');
  db.exec('PRAGMA user_version = 6;');
}

/**
 * user_version 7: `agents.provider` deja de tener CHECK (la API ya lo valida con Zod), así sumar un CLI
 * (gemini, codex…) no exige otra migración. SQLite no cambia un CHECK con ALTER: se recrea la tabla.
 */
function dropProviderCheck(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 7) return;
  const ddl = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'agents'").get() as { sql: string }).sql;
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (/provider\s+TEXT\s+NOT\s+NULL\s+CHECK/i.test(ddl)) {
      const cols = ['id', 'name', 'provider', 'model', 'config_dir', 'base_url', 'api_key', 'endpoint_preset', 'role', 'status', 'last_error', 'created_at', 'updated_at'].join(', ');
      db.exec(`
        CREATE TABLE agents_v7 (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          provider TEXT NOT NULL,
          model TEXT NOT NULL,
          config_dir TEXT,
          base_url TEXT,
          api_key TEXT,
          endpoint_preset TEXT,
          role TEXT NOT NULL DEFAULT 'idle' CHECK (role IN ('architect', 'dev', 'idle')),
          status TEXT NOT NULL CHECK (status IN ('ready', 'working', 'rate_limited', 'error')),
          last_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO agents_v7 (${cols}) SELECT ${cols} FROM agents;
        DROP TABLE agents;
        ALTER TABLE agents_v7 RENAME TO agents;
      `);
    }
    db.exec('PRAGMA user_version = 7;');
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/** user_version 8: un modelo del pool puede venir de una conexión (cuenta) y usar su URL y su clave. */
function addPoolAgentColumn(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 8) return;
  if (tableExists(db, 'router_providers') && !columnsOf(db, 'router_providers').has('agent_id')) {
    db.exec('ALTER TABLE router_providers ADD COLUMN agent_id TEXT;');
  }
  // La cuenta del pool sembrada por versiones anteriores pasa a llamarse como en la UI.
  db.prepare("UPDATE agents SET name = 'Modelos gratis' WHERE id = 'legion-free-pool' AND name = 'Free Pool (Auto Failover)'").run();
  db.exec('PRAGMA user_version = 8;');
}

/**
 * user_version 9: el FreeLLMAPI integrado reemplaza al pool "Modelos gratis". La cuenta del pool pasa a ser la de
 * FreeLLMAPI (sus sesiones siguen andando, ahora con el modelo auto) y las tablas del pool se borran: sus modelos
 * salían de cuentas de agregador, cuyas claves ya le llegan solas a FreeLLMAPI.
 */
function replacePoolWithFreeLlmApi(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 9) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    const pools = db.prepare("SELECT id FROM agents WHERE endpoint_preset = 'legion_free_pool' ORDER BY created_at").all() as Array<{
      id: string;
    }>;
    const existing = db.prepare("SELECT id FROM agents WHERE endpoint_preset = 'freellmapi' ORDER BY created_at LIMIT 1").get() as
      | { id: string }
      | undefined;
    // La cuenta que queda: la de FreeLLMAPI si ya había una; si no, la primera del pool, convertida.
    const target = existing?.id ?? pools[0]?.id;
    for (const pool of pools) {
      db.prepare("UPDATE chat_sessions SET model = 'auto' WHERE account_id = ?").run(pool.id);
      if (pool.id === target) {
        db.prepare(
          "UPDATE agents SET name = 'Gratis (FreeLLMAPI)', endpoint_preset = 'freellmapi', model = 'auto', base_url = 'http://127.0.0.1/v1', api_key = NULL, updated_at = ? WHERE id = ?"
        ).run(new Date().toISOString(), pool.id);
      } else {
        db.prepare('UPDATE chat_sessions SET account_id = ? WHERE account_id = ?').run(target!, pool.id);
        db.prepare('DELETE FROM agents WHERE id = ?').run(pool.id);
      }
    }
    db.exec('DROP TABLE IF EXISTS router_providers;');
    db.exec('DROP TABLE IF EXISTS router_settings;');
    db.exec('PRAGMA user_version = 9;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * user_version 10: las cuentas de API y agregadores (las que tienen endpoint, incluida la de FreeLLMAPI) pasan de
 * opencode a Qwen Code, que viene con Legion. Las sesiones de opencode no sirven en Qwen: se olvidan y el próximo
 * turno le pasa el historial de la conversación como contexto (igual que al cambiar de cuenta).
 */
function moveEndpointAccountsToQwen(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 10) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec("DELETE FROM cli_sessions WHERE account_id IN (SELECT id FROM agents WHERE provider = 'opencode' AND base_url IS NOT NULL)");
    db.prepare("UPDATE agents SET provider = 'qwen', updated_at = ? WHERE provider = 'opencode' AND base_url IS NOT NULL").run(new Date().toISOString());
    db.exec('PRAGMA user_version = 10;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * user_version 11: las cuentas pueden ser favoritas (van arriba en el selector de cuenta del chat). Arrancan como
 * favoritas las de los CLI (Claude, Codex, Antigravity) y la cuenta Gratis, que son las que se usan a diario.
 */
function addFavoriteToAgents(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 11) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(agents)').all() as Array<{ name: string }>;
    if (!columns.some((c) => c.name === 'favorite')) {
      db.exec('ALTER TABLE agents ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0');
    }
    db.exec("UPDATE agents SET favorite = 1 WHERE provider IN ('claude', 'codex', 'antigravity') OR endpoint_preset = 'freellmapi'");
    db.exec('PRAGMA user_version = 11;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * user_version 12: sesiones hijas. Una sesión puede tener una principal (`parent_session_id`, se suelta si la
 * principal se borra), la tarea que se le dio y su estado; los mensajes pueden llevar un origen (aviso de la hija).
 */
function addChildSessions(db: DatabaseSync): void {
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion >= 12) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    const sessionColumns = new Set((db.prepare('PRAGMA table_info(chat_sessions)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!sessionColumns.has('parent_session_id')) {
      db.exec('ALTER TABLE chat_sessions ADD COLUMN parent_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL');
    }
    if (!sessionColumns.has('child_task')) db.exec('ALTER TABLE chat_sessions ADD COLUMN child_task TEXT');
    if (!sessionColumns.has('child_status')) db.exec('ALTER TABLE chat_sessions ADD COLUMN child_status TEXT');
    const messageColumns = new Set((db.prepare('PRAGMA table_info(chat_messages)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!messageColumns.has('origin')) db.exec('ALTER TABLE chat_messages ADD COLUMN origin TEXT');
    db.exec('PRAGMA user_version = 12;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
