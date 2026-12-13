import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';

describe('Database & LegionRepository', () => {
  it('cuentas, sesiones, sesiones de CLI y mensajes', () => {
    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);

    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo', mode: 'git', defaultBranch: 'main' });
    expect(repo.listWorkspaces()).toHaveLength(1);
    expect(ws.extraDirs).toEqual([]);
    expect(repo.setWorkspaceExtraDirs(ws.id, ['C:/otra', 'C:/otra', ' '])?.extraDirs).toEqual(['C:/otra']);

    const claude = repo.createAgent({ id: 'claude-1', name: 'Claude 1', provider: 'claude', model: 'sonnet' });
    expect(claude).toMatchObject({ status: 'ready', hasApiKey: false });
    expect('role' in claude).toBe(false);

    const s1 = repo.createSession({ workspaceId: ws.id, accountId: claude.id });
    const s2 = repo.createSession({ workspaceId: ws.id });
    expect(s1).toMatchObject({ title: 'Sesión 1', accountId: 'claude-1', model: null, permissionMode: 'auto', busy: false });
    expect(s2.title).toBe('Sesión 2');
    expect(repo.updateSession(s2.id, { model: 'opus', permissionMode: 'plan' })).toMatchObject({ model: 'opus', permissionMode: 'plan' });

    repo.setCliSessionId(s1.id, claude.id, 'cli-1');
    repo.setCliSessionId(s1.id, claude.id, 'cli-2');
    expect(repo.getCliSessionId(s1.id, claude.id)).toBe('cli-2');
    expect(repo.getCliSessionId(s2.id, claude.id)).toBeNull();

    const m = repo.createMessage({ sessionId: s1.id, role: 'user', content: 'Hola', accountId: claude.id });
    expect(m).toMatchObject({ workspaceId: ws.id, sessionId: s1.id, role: 'user' });
    expect(repo.listMessages(s1.id)).toHaveLength(1);
    expect(repo.listMessages(s2.id)).toHaveLength(0);

    // Borrar la cuenta deja la sesión sin cuenta y conserva el historial
    repo.deleteAgent(claude.id);
    expect(repo.getSession(s1.id)?.accountId).toBeNull();
    expect(repo.listMessages(s1.id)).toHaveLength(1);

    // Borrar la sesión borra sus mensajes
    repo.deleteSession(s1.id);
    expect(repo.listMessages(s1.id)).toHaveLength(0);
    db.close();
  });

  it('migra permisos viejos (acceptEdits) a auto', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'legion-db-')), 'legion.db');
    const db = openDatabase(file);
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo', mode: 'git', defaultBranch: 'main' });
    const a = repo.createSession({ workspaceId: ws.id });
    const b = repo.createSession({ workspaceId: ws.id, permissionMode: 'plan' });
    // Simula una base v2: CHECK viejo y filas con acceptEdits.
    db.exec(`PRAGMA foreign_keys = OFF;
      CREATE TABLE old AS SELECT * FROM chat_sessions; DROP TABLE chat_sessions;
      CREATE TABLE chat_sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL, account_id TEXT, model TEXT,
        permission_mode TEXT NOT NULL DEFAULT 'acceptEdits' CHECK (permission_mode IN ('plan', 'acceptEdits')),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO chat_sessions SELECT id, workspace_id, title, account_id, model,
        CASE WHEN permission_mode = 'plan' THEN 'plan' ELSE 'acceptEdits' END, created_at, updated_at FROM old;
      DROP TABLE old; PRAGMA user_version = 2;`);
    db.close();

    const repo2 = new LegionRepository(openDatabase(file));
    expect(repo2.getSession(a.id)?.permissionMode).toBe('auto');
    expect(repo2.getSession(b.id)?.permissionMode).toBe('plan');
  });

  it('v7: quita el CHECK de agents.provider sin perder cuentas ni sesiones', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'legion-db-')), 'legion.db');
    const db = openDatabase(file);
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo7', mode: 'git', defaultBranch: 'main' });
    const acc = repo.createAgent({ name: 'Claude', provider: 'claude', model: 'default' });
    const s = repo.createSession({ workspaceId: ws.id, accountId: acc.id });
    // Simula una base v6: agents con el CHECK viejo de proveedores.
    db.exec(`PRAGMA foreign_keys = OFF;
      CREATE TABLE old AS SELECT * FROM agents; DROP TABLE agents;
      CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('antigravity', 'claude', 'opencode', 'mock')),
        model TEXT NOT NULL, config_dir TEXT, base_url TEXT, api_key TEXT, endpoint_preset TEXT, role TEXT,
        status TEXT NOT NULL DEFAULT 'ready', last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO agents SELECT id, name, provider, model, config_dir, base_url, api_key, endpoint_preset, role,
        status, last_error, created_at, updated_at FROM old;
      DROP TABLE old; PRAGMA user_version = 6;`);
    db.close();

    const db2 = openDatabase(file);
    const repo2 = new LegionRepository(db2);
    expect(repo2.getAgent(acc.id)?.name).toBe('Claude');
    expect(repo2.getSession(s.id)?.accountId).toBe(acc.id);
    expect(repo2.createAgent({ name: 'Codex', provider: 'codex', model: 'default' }).provider).toBe('codex');
    expect(db2.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db2.close();
  });

  it('v9: la cuenta del pool pasa a ser la de FreeLLMAPI y las tablas del pool se borran', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'legion-db-')), 'legion.db');
    const db = openDatabase(file);
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo9', mode: 'git', defaultBranch: 'main' });
    const pool = repo.createAgent({ name: 'Modelos gratis', provider: 'opencode', model: 'auto', baseUrl: 'http://127.0.0.1:4780/v1' });
    const extra = repo.createAgent({ name: 'Otro pool', provider: 'opencode', model: 'auto', baseUrl: 'http://127.0.0.1:4780/v1' });
    const s1 = repo.createSession({ workspaceId: ws.id, accountId: pool.id, model: 'google/gemma:free' });
    const s2 = repo.createSession({ workspaceId: ws.id, accountId: extra.id });
    // Simula una base v8: cuentas del pool y sus tablas.
    db.exec(`UPDATE agents SET endpoint_preset = 'legion_free_pool';
      CREATE TABLE router_settings (id TEXT PRIMARY KEY);
      CREATE TABLE router_providers (id TEXT PRIMARY KEY, agent_id TEXT);
      INSERT INTO router_providers VALUES ('p1', '${pool.id}');
      PRAGMA user_version = 8;`);
    db.close();

    const db2 = openDatabase(file);
    const repo2 = new LegionRepository(db2);
    expect(repo2.getAgent(pool.id)).toMatchObject({ name: 'Gratis (FreeLLMAPI)', endpointPreset: 'freellmapi', model: 'auto' });
    expect(repo2.getAgent(extra.id)).toBeNull();
    expect(repo2.getSession(s1.id)).toMatchObject({ accountId: pool.id, model: 'auto' });
    expect(repo2.getSession(s2.id)?.accountId).toBe(pool.id);
    const tables = db2.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'router_%'").all();
    expect(tables).toEqual([]);
    expect(repo2.getAgent(pool.id)?.provider).toBe('qwen');
    expect((db2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(12);
    db2.close();
  });

  it('v10: las cuentas con endpoint pasan de opencode a Qwen Code y olvidan sus sesiones de opencode', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'legion-db-')), 'legion.db');
    const db = openDatabase(file);
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo10', mode: 'git', defaultBranch: 'main' });
    const api = repo.createAgent({ name: 'OpenRouter', provider: 'opencode', model: 'auto', baseUrl: 'https://openrouter.ai/api/v1', endpointPreset: 'openrouter' });
    const plain = repo.createAgent({ name: 'opencode', provider: 'opencode', model: 'opencode/big-pickle' });
    const claude = repo.createAgent({ name: 'Claude', provider: 'claude', model: 'sonnet' });
    const s = repo.createSession({ workspaceId: ws.id, accountId: api.id });
    repo.setCliSessionId(s.id, api.id, 'oc-1');
    repo.setCliSessionId(s.id, plain.id, 'oc-2');
    repo.setCliSessionId(s.id, claude.id, 'cl-1');
    db.exec('PRAGMA user_version = 9;');
    db.close();

    const db2 = openDatabase(file);
    const repo2 = new LegionRepository(db2);
    expect(repo2.getAgent(api.id)?.provider).toBe('qwen');
    expect(repo2.getAgent(plain.id)?.provider).toBe('opencode');
    expect(repo2.getCliSessionId(s.id, api.id)).toBeNull();
    expect(repo2.getCliSessionId(s.id, plain.id)).toBe('oc-2');
    expect(repo2.getCliSessionId(s.id, claude.id)).toBe('cl-1');
    expect((db2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(12);
    db2.close();
  });

  it('v11: agrega favoritas y marca las cuentas de CLI y la Gratis', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'legion-db-')), 'legion.db');
    const db = openDatabase(file);
    const repo = new LegionRepository(db);
    const claude = repo.createAgent({ name: 'Claude', provider: 'claude', model: 'sonnet' });
    const codex = repo.createAgent({ name: 'Codex', provider: 'codex', model: 'gpt-5' });
    const agy = repo.createAgent({ name: 'Antigravity', provider: 'antigravity', model: 'auto' });
    const oc = repo.createAgent({ name: 'opencode', provider: 'opencode', model: 'opencode/big-pickle' });
    const or = repo.createAgent({ name: 'OpenRouter', provider: 'qwen', model: 'auto', baseUrl: 'https://openrouter.ai/api/v1', endpointPreset: 'openrouter' });
    const free = repo.createAgent({ name: 'Gratis', provider: 'qwen', model: 'auto', baseUrl: 'http://127.0.0.1/v1', endpointPreset: 'freellmapi' });
    db.exec('ALTER TABLE agents DROP COLUMN favorite;');
    db.exec('PRAGMA user_version = 10;');
    db.close();

    const db2 = openDatabase(file);
    const repo2 = new LegionRepository(db2);
    for (const a of [claude, codex, agy, free]) expect(repo2.getAgent(a.id)?.favorite).toBe(true);
    for (const a of [oc, or]) expect(repo2.getAgent(a.id)?.favorite).toBe(false);
    expect((db2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(12);

    const nueva = repo2.createAgent({ name: 'Groq', provider: 'qwen', model: 'auto', endpointPreset: 'groq' });
    expect(nueva.favorite).toBe(false);
    expect(repo2.updateAgent(nueva.id, { favorite: true })?.favorite).toBe(true);
    db2.close();
  });

  it('migración v12 agrega parent_session_id, child_task, child_status y origin', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'legion-db-')), 'legion.db');
    const db = openDatabase(file);
    db.exec('ALTER TABLE chat_sessions DROP COLUMN parent_session_id;');
    db.exec('ALTER TABLE chat_sessions DROP COLUMN child_task;');
    db.exec('ALTER TABLE chat_sessions DROP COLUMN child_status;');
    db.exec('ALTER TABLE chat_messages DROP COLUMN origin;');
    db.exec('PRAGMA user_version = 11;');
    db.close();

    const db2 = openDatabase(file);
    expect((db2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(12);
    const names = (t: string) => (db2.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(names('chat_sessions')).toEqual(expect.arrayContaining(['parent_session_id', 'child_task', 'child_status']));
    expect(names('chat_messages')).toContain('origin');
    db2.close();
  });

  it('borrar la principal deja la hija suelta', () => {
    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo12', mode: 'git', defaultBranch: 'main' });
    const principal = repo.createSession({ workspaceId: ws.id });
    const hija = repo.createSession({ workspaceId: ws.id, parentSessionId: principal.id, childTask: 'tarea', childStatus: 'en_cola' });
    expect(repo.getSession(hija.id)).toMatchObject({ parentSessionId: principal.id, childTask: 'tarea', childStatus: 'en_cola' });
    repo.deleteSession(principal.id);
    expect(repo.getSession(hija.id)?.parentSessionId).toBeNull();
    db.close();
  });

  it('origin y estado de hija ida y vuelta', () => {
    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo12b', mode: 'git', defaultBranch: 'main' });
    const principal = repo.createSession({ workspaceId: ws.id });
    const otra = repo.createSession({ workspaceId: ws.id });
    const h1 = repo.createSession({ workspaceId: ws.id, parentSessionId: principal.id, childStatus: 'en_cola' });
    const h2 = repo.createSession({ workspaceId: ws.id, parentSessionId: principal.id });
    repo.createSession({ workspaceId: ws.id, parentSessionId: otra.id });
    expect(repo.createMessage({ sessionId: principal.id, role: 'user', content: 'x', origin: 'child_report' }).origin).toBe('child_report');
    expect(repo.createMessage({ sessionId: principal.id, role: 'user', content: 'y' }).origin).toBeNull();
    expect(repo.setChildStatus(h1.id, 'corriendo')?.childStatus).toBe('corriendo');
    expect(repo.listChildSessions(principal.id).map((s) => s.id)).toEqual([h1.id, h2.id]);
    expect(repo.getSession(principal.id)).toMatchObject({ parentSessionId: null, childTask: null, childStatus: null });
    db.close();
  });

  it('limpia respuestas guardadas como JSON crudo del CLI', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'legion-db-')), 'legion.db');
    const db = openDatabase(file);
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo2', mode: 'git', defaultBranch: 'main' });
    const s = repo.createSession({ workspaceId: ws.id });
    const raw = repo.createMessage({
      sessionId: s.id,
      role: 'assistant',
      content: '{"conversation_id":"c1","status":"SUCCESS","response":"","num_turns":1,"denied_actions":[{"display_name":"Bash"}]}',
    });
    const ok = repo.createMessage({ sessionId: s.id, role: 'assistant', content: '{"response":"hola","session_id":"x"}' });
    const userJson = repo.createMessage({ sessionId: s.id, role: 'assistant', content: '{"a":1}' });
    db.exec('PRAGMA user_version = 4;');
    db.close();

    const after = new LegionRepository(openDatabase(file)).listMessages(s.id);
    const byId = new Map(after.map((m) => [m.id, m]));
    expect(byId.get(raw.id)).toMatchObject({ role: 'system', content: 'Terminó sin respuesta: el CLI bloqueó Bash por permisos.' });
    expect(byId.get(ok.id)?.content).toBe('hola');
    expect(byId.get(userJson.id)?.content).toBe('{"a":1}');
  });
});
