import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function resolveDefaultDbPath(): string {
  const baseDir =
    process.env.LEGION_DATA_DIR ||
    (process.platform === 'win32'
      ? join(process.env.APPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Roaming'), 'Legion')
      : join(process.env.HOME || '.', '.legion'));
  mkdirSync(baseDir, { recursive: true });
  return join(baseDir, 'legion.db');
}

/** Slugs del roster fijo retirado (migración única, ver `migrateSchema`). */
const RETIRED_ROSTER_SLUGS = [
  'legion',
  'principal',
  'product-analyst',
  'ux-designer',
  'ux-researcher',
  'arquitecto',
  'dev-frontend',
  'dev-backend',
  'dev',
  'qa',
  'qa-lead',
  'qa-automation',
  'reviewer',
  'security-auditor',
  'debugger',
  'devops',
  'tech-writer',
  'investigador',
];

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
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider IN ('antigravity', 'claude', 'opencode', 'mock')),
      model TEXT NOT NULL,
      config_dir TEXT,
      base_url TEXT,
      api_key TEXT,
      endpoint_preset TEXT,
      role TEXT NOT NULL CHECK (role IN ('architect', 'dev', 'idle')),
      status TEXT NOT NULL CHECK (status IN ('ready', 'working', 'rate_limited', 'error')),
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      external_session_id TEXT,
      worktree_path TEXT,
      branch_name TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(workspace_id, agent_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      from_id TEXT NOT NULL,
      to_id TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('chat', 'task', 'reply', 'review', 'handoff', 'system')),
      content TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_threads_ws ON threads(workspace_id);

    CREATE TABLE IF NOT EXISTS thread_sessions (
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      specialist_id TEXT NOT NULL,
      external_session_id TEXT,
      worktree_path TEXT,
      branch_name TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, specialist_id)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      assigned_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
      status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS file_locks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      file_path TEXT NOT NULL,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(workspace_id, file_path)
    );

    CREATE INDEX IF NOT EXISTS idx_messages_workspace_created ON messages(workspace_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_workspace_status ON tasks(workspace_id, status);
    CREATE INDEX IF NOT EXISTS idx_sessions_workspace ON sessions(workspace_id);

    CREATE TABLE IF NOT EXISTS swarms (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'done')),
      max_turns INTEGER NOT NULL DEFAULT 30,
      turn_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS swarm_channels (
      id TEXT PRIMARY KEY,
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(swarm_id, name)
    );

    CREATE TABLE IF NOT EXISTS swarm_members (
      id TEXT PRIMARY KEY,
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      model_override TEXT,
      role TEXT NOT NULL CHECK (role IN ('coordinator', 'worker', 'verifier')),
      brief TEXT NOT NULL,
      workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('inherit', 'worktree')),
      worktree_path TEXT,
      branch_name TEXT,
      channels_json TEXT NOT NULL DEFAULT '["main"]',
      state TEXT NOT NULL CHECK (state IN ('waiting', 'working', 'stopped', 'rate_limited', 'killed')),
      last_read_seq INTEGER NOT NULL DEFAULT 0,
      external_session_id TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(swarm_id, name)
    );

    CREATE TABLE IF NOT EXISTS board_messages (
      id TEXT PRIMARY KEY,
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      channel TEXT NOT NULL DEFAULT 'main',
      author_name TEXT NOT NULL,
      author_agent_id TEXT,
      text TEXT NOT NULL,
      mentions_json TEXT NOT NULL DEFAULT '[]',
      is_done INTEGER NOT NULL DEFAULT 0,
      is_stall INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(swarm_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_swarms_workspace ON swarms(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_swarm_members_swarm ON swarm_members(swarm_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_board_messages_swarm_seq ON board_messages(swarm_id, seq ASC);

    CREATE TABLE IF NOT EXISTS router_settings (
      id TEXT PRIMARY KEY CHECK (id = 'default'),
      strategy TEXT NOT NULL CHECK (strategy IN ('priority', 'fastest', 'balanced')) DEFAULT 'priority',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS router_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      preset TEXT NOT NULL,
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      api_key_enc TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 100,
      request_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      avg_latency_ms REAL,
      cooldown_until TEXT,
      last_error TEXT,
      last_used_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS specialists (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      system_prompt TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      model_override TEXT,
      permission_mode TEXT NOT NULL CHECK (permission_mode IN ('plan', 'acceptEdits')) DEFAULT 'plan',
      use_worktree INTEGER NOT NULL DEFAULT 0,
      is_primary INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS specialist_sessions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      specialist_id TEXT NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
      external_session_id TEXT,
      worktree_path TEXT,
      branch_name TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(workspace_id, specialist_id)
    );

    CREATE INDEX IF NOT EXISTS idx_specialist_sessions_ws ON specialist_sessions(workspace_id);
  `);

  // Idempotent migration for existing databases lacking OpenCode Harness columns on agents
  const agentColumns = db.prepare('PRAGMA table_info(agents)').all() as Array<{ name: string }>;
  const colNames = new Set(agentColumns.map((col) => String(col.name)));
  if (!colNames.has('base_url')) {
    db.exec('ALTER TABLE agents ADD COLUMN base_url TEXT;');
  }
  if (!colNames.has('api_key')) {
    db.exec('ALTER TABLE agents ADD COLUMN api_key TEXT;');
  }
  if (!colNames.has('endpoint_preset')) {
    db.exec('ALTER TABLE agents ADD COLUMN endpoint_preset TEXT;');
  }

  // Hilos: los mensajes cuelgan de un hilo (los anteriores se asignan al hilo General al primer uso)
  const messageColumns = new Set(
    (db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!messageColumns.has('thread_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN thread_id TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);');

  // Agentes por proyecto (workspace_id NULL = disponible en todos los proyectos)
  const specialistColumns = new Set(
    (db.prepare('PRAGMA table_info(specialists)').all() as Array<{ name: string }>).map((col) => String(col.name))
  );
  if (!specialistColumns.has('workspace_id')) {
    db.exec('ALTER TABLE specialists ADD COLUMN workspace_id TEXT;');
  }

  // Una sola vez: retirar el roster de especialistas sembrado por versiones anteriores.
  // Los agentes pasan a ser genéricos (uno por cuenta) y el usuario crea los suyos por proyecto.
  const userVersion = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (userVersion < 1) {
    const retired = RETIRED_ROSTER_SLUGS.map((slug) => `'${slug}'`).join(', ');
    db.exec(`DELETE FROM specialists WHERE slug IN (${retired});`);
    db.exec('PRAGMA user_version = 1;');
  }

  // Upgrade legacy default gemini-3-pro on seeded gemini-architect to current Gemini 4 Neon
  db.exec(
    "UPDATE agents SET model = 'gemini-4-neon-high' WHERE id = 'gemini-architect' AND model = 'gemini-3-pro';"
  );

  // Upgrade legacy invalid deepseek/deepseek-chat default on opencode-deepseek
  db.exec(
    "UPDATE agents SET model = 'opencode/deepseek-v4-pro' WHERE id = 'opencode-deepseek' AND model = 'deepseek/deepseek-chat';"
  );

  // Rename legacy primary specialist @principal (Comandante) -> @legion (Legión)
  db.exec(
    "UPDATE specialists SET slug = 'legion', name = 'Legión', system_prompt = REPLACE(system_prompt, '@principal (Comandante)', '@legion (Legión)') WHERE is_primary = 1 AND slug = 'principal' AND NOT EXISTS (SELECT 1 FROM specialists WHERE slug = 'legion');"
  );
}
