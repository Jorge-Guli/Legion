import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CHATS_WORKSPACE_ID, isChatsWorkspace, type ChatSession, type Message } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';
import { startLegionCore } from '../index.js';
import { SkillsService } from '../services/skills-service.js';
import { SessionService } from '../services/session-service.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function boot(handler: ConstructorParameters<typeof MockAdapter>[0]) {
  const mock = new MockAdapter(handler);
  const core = await startLegionCore({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    dataDir: createTempDir('legion-data-'),
    adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
  });
  const ws = core.sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P1' });
  return { core, mock, ws, base: `http://127.0.0.1:${core.port}` };
}

const lastLine = (prompt: string) => prompt.split('\n').pop()!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Sesiones: cambiar de cuenta sin perder la conversación', () => {
  it('la cuenta nueva recibe lo que no vio; al volver, cada cuenta retoma su propia sesión de CLI', async () => {
    const { core, mock, ws } = await boot((req) => ({
      text: `resp de ${req.agent.name}`,
      externalSessionId: req.externalSessionId ?? `cli-${req.agent.id}`,
    }));
    try {
      const [gemini, claude] = core.repo.listAgents();
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: gemini.id });

      await core.sessions.send(session.id, { message: 'Armá el modelo de datos' });
      expect(mock.calls[0].prompt).toBe('Armá el modelo de datos');
      expect(mock.calls[0].externalSessionId).toBeNull();
      expect(mock.calls[0].cwd).toBe(ws.path);

      // Cambio de cuenta y de modelo en el mismo envío
      await core.sessions.send(session.id, { message: 'Seguí con la API', accountId: claude.id, model: 'opus' });
      const second = mock.calls[1];
      expect(second.agent.id).toBe(claude.id);
      expect(second.agent.model).toBe('opus');
      expect(second.externalSessionId).toBeNull();
      expect(second.prompt).toContain('Armá el modelo de datos');
      expect(second.prompt).toContain(`resp de ${gemini.name}`);
      expect(lastLine(second.prompt)).toBe('Seguí con la API');

      // Vuelta a la primera cuenta: retoma su sesión y recibe solo lo nuevo
      await core.sessions.send(session.id, { message: 'Revisalo', accountId: gemini.id });
      const third = mock.calls[2];
      expect(third.externalSessionId).toBe(`cli-${gemini.id}`);
      expect(third.agent.model).toBe(gemini.model); // al cambiar de cuenta sin modelo, usa el de la cuenta
      expect(third.prompt).toContain('Seguí con la API');
      expect(third.prompt).not.toContain('Armá el modelo de datos');

      const messages = core.repo.listMessages(session.id);
      expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
      expect(messages[3]).toMatchObject({ accountId: claude.id, model: 'opus' });
      expect(core.repo.getSession(session.id)).toMatchObject({ accountId: gemini.id, model: null, busy: false });
    } finally {
      await core.close();
    }
  });

  it('sin cuenta elegida no envía', async () => {
    const { core, ws } = await boot(() => ({ text: 'ok' }));
    try {
      const session = core.repo.createSession({ workspaceId: ws.id });
      await expect(core.sessions.send(session.id, { message: 'hola' })).rejects.toThrow(/Elegí una cuenta/);
    } finally {
      await core.close();
    }
  });

  it('límite de uso: avisa en la sesión y la próxima cuenta sigue con el contexto', async () => {
    const { core, mock, ws } = await boot((req) =>
      req.agent.provider === 'antigravity'
        ? { text: '', exitCode: 1, rateLimited: true, errorMessage: '429 quota exceeded' }
        : { text: 'sigo yo' }
    );
    try {
      const [gemini, claude] = core.repo.listAgents();
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: gemini.id });
      const first = await core.sessions.send(session.id, { message: 'Objetivo X' });
      expect(first.replyMessage.role).toBe('system');
      expect(core.repo.getAgent(gemini.id)?.status).toBe('rate_limited');

      await core.sessions.send(session.id, { message: 'continuá', accountId: claude.id });
      expect(mock.calls[1].prompt).toContain('Objetivo X');
      expect(mock.calls[1].prompt).not.toContain('alcanzó su límite');
    } finally {
      await core.close();
    }
  });

  it('el CLI pide permiso: Legion muestra la pregunta y, al aprobar, la misma cuenta sigue con eso habilitado', async () => {
    const { core, mock, ws } = await boot((req) =>
      req.grant?.length
        ? { text: 'Listo, actualicé index.html', externalSessionId: req.externalSessionId }
        : {
            text: '',
            externalSessionId: req.externalSessionId ?? 'conv-1',
            deniedActions: ['Edit'],
            deniedDetails: ['Edit (index.html)'],
          }
    );
    try {
      const account = core.repo.listAgents()[0];
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const { replyMessage } = await core.sessions.send(session.id, { message: 'actualizá la landing' });
      expect(replyMessage.role).toBe('system');
      expect(replyMessage.content).toContain('pide permiso para: Edit (index.html)');
      expect(replyMessage.approval).toEqual({ actions: ['Edit'], details: ['Edit (index.html)'], status: 'pending' });

      const res = await core.sessions.answerApproval(replyMessage.id, true);
      expect(res.message.approval?.status).toBe('approved');
      expect(mock.calls[1]).toMatchObject({ grant: ['Edit'], externalSessionId: 'conv-1' });
      expect(res.replyMessage?.content).toBe('Listo, actualicé index.html');
      await expect(core.sessions.answerApproval(replyMessage.id, true)).rejects.toThrow('ya fue respondido');

      // Rechazar solo lo registra: no corre otro turno.
      const again = await core.sessions.send(session.id, { message: 'otra cosa' });
      expect(again.replyMessage.approval?.status).toBe('pending');
      // (esa corrida pide permiso porque el mock niega sin grant)
      const rejected = await core.sessions.answerApproval(again.replyMessage.id, false);
      expect(rejected.message.approval?.status).toBe('rejected');
      expect(mock.calls).toHaveLength(3);
    } finally {
      await core.close();
    }
  });

  it('pedido en vivo: el CLI espera en medio del turno y sigue con la respuesta, sin relanzar', async () => {
    const { core, mock, ws } = await boot(async (req) => {
      const tool = await req.onPermissionRequest!({ kind: 'tool', toolName: 'Bash', details: ['Bash (npm test)'] });
      const q = await req.onPermissionRequest!({
        kind: 'question',
        toolName: 'AskUserQuestion',
        details: ['¿Color?'],
        questions: [{ question: '¿Color?', options: [{ label: 'Rojo' }, { label: 'Azul' }] }],
      });
      return { text: `bash:${tool.approve} color:${q.answers?.['¿Color?']}` };
    });
    try {
      const account = core.repo.listAgents()[0];
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const turn = core.sessions.send(session.id, { message: 'corré los tests' });

      const pendingLive = async () => {
        for (let i = 0; i < 50; i++) {
          const m = core.repo.listMessages(session.id).find((x) => x.approval?.live && x.approval.status === 'pending');
          if (m) return m;
          await sleep(10);
        }
        throw new Error('no apareció el pedido en vivo');
      };

      const first = await pendingLive();
      expect(first.content).toContain('pide permiso para: Bash (npm test)');
      expect(first.approval).toMatchObject({ kind: 'tool', live: true, actions: ['Bash'] });
      expect(core.repo.busySessions.has(session.id)).toBe(true);
      expect((await core.sessions.answerApproval(first.id, false)).message.approval?.status).toBe('rejected');

      const second = await pendingLive();
      expect(second.approval?.questions?.[0].options.map((o) => o.label)).toEqual(['Rojo', 'Azul']);
      const answered = await core.sessions.answerApproval(second.id, true, { '¿Color?': 'Azul' });
      expect(answered.message.approval).toMatchObject({ status: 'approved', answers: { '¿Color?': 'Azul' } });

      const { replyMessage } = await turn;
      expect(replyMessage.content).toBe('bash:false color:Azul');
      expect(mock.calls).toHaveLength(1);
      await expect(core.sessions.answerApproval(first.id, true)).rejects.toThrow('ya fue respondido');
    } finally {
      await core.close();
    }
  });

  it('detener: corta el turno en curso, libera al CLI que esperaba y la sesión sigue usable', async () => {
    let calls = 0;
    const { core, ws } = await boot(async (req) => {
      calls++;
      if (calls > 1) return { text: 'segundo turno ok' };
      void req.onPermissionRequest!({ kind: 'tool', toolName: 'Bash', details: ['Bash (npm i)'] });
      await new Promise<void>((resolve) => req.signal!.addEventListener('abort', () => resolve(), { once: true }));
      return { text: '', exitCode: 1, errorMessage: 'aborted' };
    });
    try {
      const account = core.repo.listAgents()[0];
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      expect(core.sessions.cancelTurn(session.id)).toBe(false);
      const turn = core.sessions.send(session.id, { message: 'instalá todo' });
      await sleep(30);
      expect(core.sessions.cancelTurn(session.id)).toBe(true);
      const { replyMessage } = await turn;
      expect(replyMessage.content).toBe(`Detuviste el turno de ${account.name}.`);
      expect(core.repo.getAgent(account.id)?.status).toBe('ready');
      const live = core.repo.listMessages(session.id).find((m) => m.approval?.live)!;
      expect(live.approval?.status).toBe('expired');
      const next = await core.sessions.send(session.id, { message: 'otra' });
      expect(next.replyMessage.content).toBe('segundo turno ok');
    } finally {
      await core.close();
    }
  });

  it('aprobar el plan pasa la sesión a "Puede trabajar"; rechazar y quedarse sin texto lo explica', async () => {
    const { core, ws } = await boot(async (req) => {
      const d = await req.onPermissionRequest!(
        req.permissionMode === 'plan'
          ? { kind: 'plan', toolName: 'ExitPlanMode', details: ['Salir de modo plan y ejecutar'], plan: '1. hacer' }
          : { kind: 'tool', toolName: 'Write', details: ['Write (a.txt)'] }
      );
      return { text: d.approve ? 'ejecuté el plan' : '' };
    });
    try {
      const account = core.repo.listAgents()[0];
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id, permissionMode: 'plan' });
      const waitPending = async () => {
        for (let i = 0; i < 50; i++) {
          const m = core.repo.listMessages(session.id).find((x) => x.approval?.live && x.approval.status === 'pending');
          if (m) return m;
          await sleep(10);
        }
        throw new Error('sin pedido');
      };
      const t1 = core.sessions.send(session.id, { message: 'planeá' });
      await core.sessions.answerApproval((await waitPending()).id, true);
      expect((await t1).replyMessage.content).toBe('ejecuté el plan');
      expect(core.repo.getSession(session.id)?.permissionMode).toBe('auto');

      const t2 = core.sessions.send(session.id, { message: 'escribí' });
      await core.sessions.answerApproval((await waitPending()).id, false);
      expect((await t2).replyMessage.content).toBe(
        `Rechazaste Write (a.txt) y ${account.name} terminó el turno sin responder. Decile cómo seguir.`
      );
    } finally {
      await core.close();
    }
  });

  it('pedido en vivo sin responder: al terminar el turno queda vencido', async () => {
    const { core, ws } = await boot(async (req) => {
      void req.onPermissionRequest!({ kind: 'tool', toolName: 'Write', details: ['Write (a.txt)'] });
      await sleep(20);
      return { text: 'terminé igual' };
    });
    try {
      const account = core.repo.listAgents()[0];
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      await core.sessions.send(session.id, { message: 'hola' });
      const live = core.repo.listMessages(session.id).find((m) => m.approval?.live)!;
      expect(live.approval?.status).toBe('expired');
      await expect(core.sessions.answerApproval(live.id, true)).rejects.toThrow('ya fue respondido');
    } finally {
      await core.close();
    }
  });

  it('en "Solo lectura" un bloqueo no pide permiso: sugiere cambiar de modo', async () => {
    const { core, ws } = await boot(() => ({ text: '', deniedActions: ['Bash'] }));
    try {
      const account = core.repo.listAgents()[0];
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id, permissionMode: 'plan' });
      const { replyMessage } = await core.sessions.send(session.id, { message: 'corré los tests' });
      expect(replyMessage.approval).toBeNull();
      expect(replyMessage.content).toContain('Pasá la sesión a "Puede trabajar"');
    } finally {
      await core.close();
    }
  });

  it('sesiones distintas corren en paralelo; en la misma sesión los turnos van en cola', async () => {
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    const { core, ws } = await boot(async (req) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push(`start:${lastLine(req.prompt)}`);
      await sleep(40);
      order.push(`end:${lastLine(req.prompt)}`);
      active -= 1;
      return { text: 'ok' };
    });
    try {
      const account = core.repo.listAgents()[1];
      const s1 = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const s2 = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const other = core.sessions.createWorkspace({ path: createTempDir('legion-ws2-'), name: 'P2' });
      const s3 = core.repo.createSession({ workspaceId: other.id, accountId: account.id });

      const p1 = core.sessions.send(s1.id, { message: 'a1' });
      const p2 = core.sessions.send(s1.id, { message: 'a2' });
      expect(core.repo.getSession(s1.id)?.busy).toBe(true);
      await Promise.all([p1, p2, core.sessions.send(s2.id, { message: 'b1' }), core.sessions.send(s3.id, { message: 'c1' })]);

      expect(maxActive).toBe(3);
      expect(order.indexOf('end:a1')).toBeLessThan(order.indexOf('start:a2'));
      expect(core.repo.getSession(s1.id)?.busy).toBe(false);
      // La cuenta queda lista recién cuando terminan todas las sesiones que la usaban
      expect(core.repo.getAgent(account.id)?.status).toBe('ready');
      expect(core.repo.listMessages(s3.id)).toHaveLength(2);
    } finally {
      await core.close();
    }
  });

  it('no deja borrar una sesión con un turno en curso', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { core, base, ws } = await boot(async () => {
      await gate;
      return { text: 'ok' };
    });
    try {
      const account = core.repo.listAgents()[1];
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const pending = core.sessions.send(session.id, { message: 'largo' });
      await sleep(10);

      const busy = (await (await fetch(`${base}/api/sessions/busy`)).json()) as { busy: Array<{ sessionId: string }> };
      expect(busy.busy.map((b) => b.sessionId)).toEqual([session.id]);
      const del = await fetch(`${base}/api/sessions/${session.id}`, { method: 'DELETE' });
      expect(del.status).toBe(409);

      release();
      await pending;
      const del2 = await fetch(`${base}/api/sessions/${session.id}`, { method: 'DELETE' });
      expect(del2.status).toBe(200);
    } finally {
      await core.close();
    }
  });

  it('REST: lista (sin crear), crea, cambia cuenta/modelo y envía', async () => {
    const { core, base, ws } = await boot(() => ({ text: 'hola!' }));
    try {
      const listed = (await (await fetch(`${base}/api/workspaces/${ws.id}/sessions`)).json()) as { sessions: ChatSession[] };
      expect(listed.sessions).toHaveLength(0);
      const created = (await (
        await fetch(`${base}/api/workspaces/${ws.id}/sessions`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })
      ).json()) as { session: ChatSession };
      const id = created.session.id;
      const account = core.repo.listAgents()[1];

      const patched = (await (
        await fetch(`${base}/api/sessions/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId: account.id, model: 'haiku', title: 'API' }),
        })
      ).json()) as { session: ChatSession };
      expect(patched.session).toMatchObject({ accountId: account.id, model: 'haiku', title: 'API' });

      const sent = await fetch(`${base}/api/sessions/${id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hola' }),
      });
      expect(sent.status).toBe(200);
      const msgs = (await (await fetch(`${base}/api/sessions/${id}/messages`)).json()) as { messages: Message[] };
      expect(msgs.messages.map((m) => [m.role, m.content])).toEqual([
        ['user', 'hola'],
        ['assistant', 'hola!'],
      ]);
      expect(msgs.messages[1]).toMatchObject({ workspaceId: ws.id, model: 'haiku' });
    } finally {
      await core.close();
    }
  });
});

describe('Migración desde el modelo de agentes', () => {
  it('los hilos pasan a sesiones con sus mensajes y las sesiones de CLI por cuenta', () => {
    const dir = createTempDir('legion-mig-');
    const dbPath = join(dir, 'legion.db');
    const legacy = new DatabaseSync(dbPath);
    const t = '2026-01-01T00:00:00.000Z';
    legacy.exec(`
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, mode TEXT NOT NULL, default_branch TEXT NOT NULL DEFAULT 'main', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, config_dir TEXT, role TEXT NOT NULL, status TEXT NOT NULL, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, type TEXT NOT NULL, content TEXT NOT NULL, metadata_json TEXT, created_at TEXT NOT NULL, thread_id TEXT);
      CREATE TABLE threads (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE thread_sessions (thread_id TEXT NOT NULL, specialist_id TEXT NOT NULL, external_session_id TEXT, worktree_path TEXT, branch_name TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (thread_id, specialist_id));
      CREATE TABLE specialists (id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL, system_prompt TEXT NOT NULL, account_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE swarms (id TEXT PRIMARY KEY);
      INSERT INTO workspaces VALUES ('w1', 'P', '/tmp/p', 'folder', 'main', '${t}', '${t}');
      INSERT INTO agents VALUES ('acc1', 'Claude 1', 'claude', 'sonnet', NULL, 'dev', 'working', NULL, '${t}', '${t}');
      INSERT INTO threads VALUES ('th1', 'w1', 'General', '${t}');
      INSERT INTO specialists VALUES ('sp1', 'cuenta-acc1', 'Claude 1', '', 'acc1', '${t}', '${t}');
      INSERT INTO thread_sessions VALUES ('th1', 'sp1', 'cli-abc', NULL, NULL, '${t}');
      INSERT INTO messages VALUES ('m0', 'w1', 'human', 'x', 'chat', 'viejo sin hilo', NULL, '2025-12-31T00:00:00.000Z', NULL);
      INSERT INTO messages VALUES ('m1', 'w1', 'human', 'cuenta-acc1', 'chat', 'hola', NULL, '${t}', 'th1');
      INSERT INTO messages VALUES ('m2', 'w1', 'cuenta-acc1', 'human', 'chat', 'buenas', '{"accountId":"acc1"}', '${t}', 'th1');
      INSERT INTO messages VALUES ('m3', 'w1', 'legion', 'dev', 'task', 'tarea vieja', NULL, '${t}', 'th1');
    `);
    legacy.close();

    const db = openDatabase(dbPath);
    const repo = new LegionRepository(db);
    const sessions = repo.listSessions('w1');
    expect(sessions.map((s) => s.id)).toEqual(['th1']);
    expect(repo.listMessages('th1').map((m) => [m.id, m.role, m.accountId])).toEqual([
      ['m0', 'user', null],
      ['m1', 'user', null],
      ['m2', 'assistant', 'acc1'],
    ]);
    expect(repo.getCliSessionId('th1', 'acc1')).toBe('cli-abc');
    expect(repo.getAgent('acc1')).toMatchObject({ status: 'ready', provider: 'claude' });
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name);
    for (const legacyTable of ['threads', 'messages', 'specialists', 'thread_sessions', 'swarms']) {
      expect(tables).not.toContain(legacyTable);
    }
    // Nueva cuenta funciona aunque la tabla agents sea la vieja (role sin default)
    expect(repo.createAgent({ name: 'Nueva', provider: 'claude', model: 'sonnet' }).name).toBe('Nueva');
    db.close();

    // Idempotente
    const again = openDatabase(dbPath);
    expect(new LegionRepository(again).listMessages('th1')).toHaveLength(3);
    again.close();
  });
});

describe('Skills por proyecto', () => {
  it('lista las globales y las copia al proyecto', () => {
    const globalRoot = createTempDir('legion-skills-global-');
    const project = createTempDir('legion-skills-proj-');
    mkdirSync(join(globalRoot, 'openspec'), { recursive: true });
    writeFileSync(join(globalRoot, 'openspec', 'SKILL.md'), ['---', 'name: openspec', 'description: Specs primero', '---', '# x'].join('\n'), 'utf8');
    const svc = new SkillsService(globalRoot);

    expect(svc.list(project)).toEqual({ project: [], available: [{ name: 'openspec', description: 'Specs primero' }] });
    svc.install(project, 'openspec');
    const after = svc.list(project);
    expect(after.project.map((s) => s.name)).toEqual(['openspec']);
    expect(after.available).toEqual([]);
    expect(() => svc.install(project, '../etc')).toThrow(/Invalid/);
    expect(() => svc.install(project, 'nope')).toThrow(/not found/);
  });
});

describe('Proyectos: Git o carpeta', () => {
  it('detecta git al listar, también después de git init y en subcarpetas de un repo', async () => {
    const { core } = await boot(() => ({ text: 'ok' }));
    try {
      const dir = createTempDir('legion-git-');
      const ws = core.sessions.createWorkspace({ path: dir });
      expect(ws.mode).toBe('folder');

      const git = (args: string[], cwd = dir) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
      git(['init', '-q', '-b', 'trabajo']);
      const listed = core.sessions.listWorkspaces().find((w) => w.id === ws.id)!;
      expect(listed).toMatchObject({ mode: 'git', defaultBranch: 'trabajo' });

      const sub = join(dir, 'web');
      mkdirSync(sub);
      expect(core.sessions.createWorkspace({ path: sub })).toMatchObject({ mode: 'git', defaultBranch: 'trabajo' });
    } finally {
      await core.close();
    }
  });
});

describe('Chats: sesiones sin proyecto', () => {
  function service() {
    const repo = new LegionRepository(openDatabase(':memory:'));
    return { repo, sessions: new SessionService(repo, new AdapterRegistry({ mock: new MockAdapter() })) };
  }

  it('ensureChatsWorkspace crea Chats en <dataDir>/chats', () => {
    const { sessions } = service();
    const dataDir = createTempDir('legion-chats-');
    const ws = sessions.ensureChatsWorkspace(dataDir);
    expect(ws).toMatchObject({ id: CHATS_WORKSPACE_ID, name: 'Chats', path: resolve(dataDir, 'chats'), mode: 'folder' });
    expect(existsSync(ws.path)).toBe(true);
    expect(isChatsWorkspace(ws)).toBe(true);
  });

  it('ensureChatsWorkspace es idempotente y actualiza la ruta', () => {
    const { sessions } = service();
    const a = createTempDir('legion-chats-a-');
    const b = createTempDir('legion-chats-b-');
    sessions.ensureChatsWorkspace(a);
    sessions.ensureChatsWorkspace(a);
    expect(sessions.listWorkspaces().filter((w) => w.id === CHATS_WORKSPACE_ID)).toHaveLength(1);
    const moved = sessions.ensureChatsWorkspace(b);
    expect(moved.id).toBe(CHATS_WORKSPACE_ID);
    expect(moved.path).toBe(resolve(b, 'chats'));
    expect(sessions.listWorkspaces().filter((w) => w.id === CHATS_WORKSPACE_ID)).toHaveLength(1);
  });

  it('ensureChatsWorkspace no rompe si un proyecto ya usa esa ruta', () => {
    const { sessions } = service();
    const dataDir = createTempDir('legion-chats-');
    const user = sessions.createWorkspace({ path: join(dataDir, 'chats'), name: 'mío' });
    const ws = sessions.ensureChatsWorkspace(dataDir);
    expect(ws.id).toBe(CHATS_WORKSPACE_ID);
    expect(ws.path).toBe(resolve(dataDir, 'chats-legion'));
    expect(sessions.listWorkspaces().some((w) => w.id === user.id)).toBe(true);
  });

  it('ensureChatsWorkspace no rompe si chats y chats-legion ya son proyectos', () => {
    const { sessions } = service();
    const dataDir = createTempDir('legion-chats-');
    sessions.createWorkspace({ path: join(dataDir, 'chats'), name: 'uno' });
    sessions.createWorkspace({ path: join(dataDir, 'chats-legion'), name: 'dos' });
    const ws = sessions.ensureChatsWorkspace(dataDir);
    expect(ws.id).toBe(CHATS_WORKSPACE_ID);
    expect(ws.path).toBe(resolve(dataDir, 'chats-legion-2'));
  });

  it('listSessions no crea sesiones', () => {
    const { sessions } = service();
    const ws = sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P' });
    expect(sessions.listSessions(ws.id)).toEqual([]);
  });

  it('listAllSessions devuelve sesiones de todos los proyectos, más reciente primero', async () => {
    const { repo, sessions } = service();
    const w1 = sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P1' });
    const w2 = sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P2' });
    const s1 = repo.createSession({ workspaceId: w1.id });
    await sleep(5);
    const s2 = repo.createSession({ workspaceId: w2.id });
    await sleep(5);
    repo.updateSession(s1.id, { title: 'tocada' });
    expect(sessions.listAllSessions().map((s) => s.id)).toEqual([s1.id, s2.id]);
  });
});

describe('Turno fallido de una cuenta con endpoint', () => {
  it('muestra el motivo que vio el proxy en vez de "límite de uso" o el texto del CLI', async () => {
    const repo = new LegionRepository(openDatabase(':memory:'));
    const mock = new MockAdapter(() => ({ text: '', exitCode: 1, rateLimited: true, errorMessage: 'Request timeout after 61s.' }));
    const reason = 'Gratis (FreeLLMAPI): ningún proveedor gratis pudo responder. Probó: ovh/x (saturado o sin cuota).';
    const sessions = new SessionService(repo, new AdapterRegistry({ qwen: mock, mock }), {
      takeEndpointError: () => reason,
    });
    const ws = sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P' });
    const account = repo.createAgent({ name: 'Gratis (FreeLLMAPI)', provider: 'qwen', model: 'auto', baseUrl: 'http://127.0.0.1:1/v1' });
    const session = repo.createSession({ workspaceId: ws.id, accountId: account.id });
    const { replyMessage } = await sessions.send(session.id, { message: 'hola' });
    expect(replyMessage.role).toBe('system');
    expect(replyMessage.content).toBe(reason);
    expect(repo.getAgent(account.id)).toMatchObject({ status: 'error', lastError: reason });
  });
});

describe('Sesiones: resultado del turno, MCP y turnos internos', () => {
  async function outcomeOf(handler: Parameters<typeof boot>[0], permissionMode: 'plan' | 'auto' | 'bypass' = 'auto') {
    const { core, ws } = await boot(handler);
    try {
      const [account] = core.repo.listAgents();
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id, permissionMode });
      const events: Array<Record<string, unknown>> = [];
      core.sessions.on('turn:end', (e) => events.push(e));
      await core.sessions.send(session.id, { message: 'hacé algo' });
      return { events, session, account };
    } finally {
      await core.close();
    }
  }

  it('turn:end informa el resultado', async () => {
    const ok = await outcomeOf(() => ({ text: 'listo' }));
    expect(ok.events).toEqual([
      { sessionId: ok.session.id, outcome: 'terminada', text: 'listo', accountId: ok.account.id, model: ok.account.model },
    ]);
    const limit = await outcomeOf(() => ({ text: '', exitCode: 1, rateLimited: true, errorMessage: 'Rate limit' }));
    expect(limit.events[0]).toMatchObject({ outcome: 'limite', text: 'Rate limit' });
    const error = await outcomeOf(() => ({ text: '', exitCode: 1, errorMessage: 'se rompió' }));
    expect(error.events[0]).toMatchObject({ outcome: 'error', text: 'se rompió' });
    const waiting = await outcomeOf(() => ({ text: '', deniedActions: ['Bash'] }), 'auto');
    expect(waiting.events[0]).toMatchObject({ outcome: 'esperando' });
  });

  it('una sesión principal recibe mcp y el token muere con el turno', async () => {
    let seen: { url: string; token: string; ctx: unknown } | undefined;
    const holder: { core?: Awaited<ReturnType<typeof boot>>['core'] } = {};
    const { core, ws } = await boot((req) => {
      seen = { url: req.mcp!.url, token: req.mcp!.token, ctx: holder.core!.mcpTokens.resolve(req.mcp!.token) };
      return { text: 'ok' };
    });
    holder.core = core;
    try {
      const [account] = core.repo.listAgents();
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      await core.sessions.send(session.id, { message: 'hola' });
      expect(seen!.url.endsWith('/mcp')).toBe(true);
      expect(seen!.ctx).toEqual({ sessionId: session.id, accountId: account.id });
      expect(core.mcpTokens.resolve(seen!.token)).toBeNull();
    } finally {
      await core.close();
    }
  });

  it('una sesión hija no recibe mcp', async () => {
    const { core, mock, ws } = await boot(() => ({ text: 'ok' }));
    try {
      const [account] = core.repo.listAgents();
      const parent = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const child = core.repo.createSession({ workspaceId: ws.id, accountId: account.id, parentSessionId: parent.id });
      await core.sessions.send(child.id, { message: 'hola' });
      expect(mock.calls[0].mcp).toBeUndefined();
    } finally {
      await core.close();
    }
  });

  it('enqueueInternal guarda el origen y antepone el contexto extra', async () => {
    const { core, mock, ws } = await boot(() => ({ text: 'ok' }));
    try {
      const [account] = core.repo.listAgents();
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const { userMessage } = await core.sessions.enqueueInternal(session.id, 'la tarea', {
        origin: 'parent_task',
        extraContext: '[CONTEXTO EXTRA]',
      });
      expect(userMessage.origin).toBe('parent_task');
      expect(mock.calls[0].prompt.startsWith('[CONTEXTO EXTRA]')).toBe(true);
      expect(lastLine(mock.calls[0].prompt)).toBe('la tarea');
      expect(core.sessions.isQueuedOrRunning(session.id)).toBe(false);
    } finally {
      await core.close();
    }
  });

  it('no borra una sesión con hijas activas', async () => {
    const { core, ws } = await boot(() => ({ text: 'ok' }));
    try {
      const [account] = core.repo.listAgents();
      const parent = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const child = core.repo.createSession({ workspaceId: ws.id, accountId: account.id, parentSessionId: parent.id, childStatus: 'corriendo' });
      expect(() => core.sessions.deleteSession(parent.id)).toThrow('sesiones hijas trabajando');
      core.repo.setChildStatus(child.id, 'terminada');
      expect(core.sessions.deleteSession(parent.id)).toBe(true);
    } finally {
      await core.close();
    }
  });
});

describe('Sesiones: turn:end cuando el turno falla antes de lanzar el CLI', () => {
  it('emite error una vez y el error sigue llegando a quien llamó', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { core, ws } = await boot(async () => {
      await gate;
      return { text: 'ok' };
    });
    try {
      const [account] = core.repo.listAgents();
      const session = core.repo.createSession({ workspaceId: ws.id, accountId: account.id });
      const events: Array<Record<string, unknown>> = [];
      core.sessions.on('turn:end', (e) => events.push(e));
      const first = core.sessions.send(session.id, { message: 'uno' });
      const queued = core.sessions.enqueueInternal(session.id, 'dos', { origin: 'parent_task' });
      const rejected = queued.then(() => null, (e: Error) => e.message);
      await sleep(20); // el primer turno ya está dentro del CLI
      core.repo.updateSession(session.id, { accountId: null });
      release();
      await first;
      expect(await rejected).toBe('Elegí una cuenta para esta sesión.');
      expect(events.filter((e) => e.outcome === 'error')).toHaveLength(1);
      expect(events).toHaveLength(2);
      expect(events[1]).toMatchObject({ sessionId: session.id, outcome: 'error', accountId: '' });
    } finally {
      await core.close();
    }
  });
});
