import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Message, Specialist } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';
import { SkillsService } from '../services/skills-service.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createTempGitRepo(): string {
  const dir = createTempDir('legion-spec-git-');
  execFileSync('git', ['init'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@legion.local'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Legion Test'], { cwd: dir });
  writeFileSync(join(dir, 'README.md'), '# Legion Agents Test\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function boot(handler: ConstructorParameters<typeof MockAdapter>[0]) {
  const dataDir = createTempDir('legion-spec-data-');
  const mock = new MockAdapter(handler);
  const core = await startLegionCore({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    dataDir,
    adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
  });
  return { core, mock, base: `http://127.0.0.1:${core.port}` };
}

describe('Agentes genéricos por proyecto', () => {
  it('crea un agente genérico por cuenta y no siembra roster', async () => {
    const { core } = await boot(() => ({ text: 'ok', externalSessionId: 's1' }));
    try {
      const accounts = core.repo.listAgents();
      const agents = core.specialistRepo.list();
      expect(agents.length).toBe(accounts.length);
      for (const a of agents) {
        expect(a.systemPrompt).toBe('');
        expect(a.workspaceId).toBeNull();
      }
      expect(core.specialistRepo.getBySlug('arquitecto')).toBeNull();
      // idempotente
      expect(core.orchestrator.ensureAgentPerAccount()).toHaveLength(0);
    } finally {
      await core.close();
    }
  });

  it('crea y borra agentes por REST con slug automático', async () => {
    const { core, base } = await boot(() => ({ text: 'ok', externalSessionId: 's1' }));
    try {
      const account = core.repo.listAgents()[0];
      const ws = core.orchestrator.createWorkspace({ path: createTempDir('legion-spec-ws-'), name: 'P1' });
      const created = await fetchJson<{ specialist: Specialist }>(`${base}/api/specialists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Mi Agente Ñandú', accountId: account.id, workspaceId: ws.id }),
      });
      expect(created.status).toBe(201);
      expect(created.data.specialist.slug).toMatch(/^mi-agente-nandu-[a-f0-9]{4}$/);
      expect(created.data.specialist.systemPrompt).toBe('');
      expect(created.data.specialist.workspaceId).toBe(ws.id);

      const del = await fetchJson<unknown>(`${base}/api/specialists/${created.data.specialist.id}`, { method: 'DELETE' });
      expect(del.status).toBe(200);
    } finally {
      await core.close();
    }
  });

  it('el hilo es del proyecto: otro agente recibe lo que no vio y cada uno mantiene su sesión', async () => {
    const { core, mock } = await boot((req) => ({
      text: `resp ${mock_calls_counter(req.prompt)}`,
      externalSessionId: req.externalSessionId ?? `sess-${Math.random().toString(36).slice(2, 8)}`,
    }));
    try {
      const accounts = core.repo.listAgents();
      const a1 = core.specialistRepo.list().find((s) => s.accountId === accounts[0].id)!;
      const a2 = core.specialistRepo.create({ name: 'Segundo', accountId: accounts[0].id });
      const ws = core.orchestrator.createWorkspace({ path: createTempDir('legion-spec-ws-'), name: 'P1' });

      await core.orchestrator.chatWithAgent(ws.id, 'Armá el modelo de datos', a1.slug);
      const first = mock.calls[0];
      // Agente genérico sin historia: el prompt es solo el mensaje
      expect(first.prompt).toBe('Armá el modelo de datos');
      expect(first.externalSessionId).toBeNull();

      await core.orchestrator.chatWithAgent(ws.id, 'Seguí con la API', a2.slug);
      const second = mock.calls[1];
      expect(second.externalSessionId).toBeNull(); // sesión propia, vacía
      expect(second.prompt).toContain('CONTEXTO DEL HILO');
      expect(second.prompt).toContain('Armá el modelo de datos');
      expect(second.prompt).toContain('Seguí con la API');

      // a1 vuelve: ve lo ocurrido desde su último turno, no su propio mensaje previo repetido
      await core.orchestrator.chatWithAgent(ws.id, 'Volvé a revisar', a1.slug);
      const third = mock.calls[2];
      expect(third.externalSessionId).not.toBeNull();
      expect(third.prompt).toContain('Seguí con la API');
      expect(third.prompt).not.toContain('Armá el modelo de datos');
    } finally {
      await core.close();
    }
  });

  it('agentes distintos del mismo proyecto corren en paralelo; el mismo agente hace cola', async () => {
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    const dataDir = createTempDir('legion-spec-par-');
    const slow = {
      async run(req: { prompt: string }) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        order.push(`start:${req.prompt.split(String.fromCharCode(10)).pop()}`);
        await new Promise((r) => setTimeout(r, 60));
        order.push(`end:${req.prompt.split(String.fromCharCode(10)).pop()}`);
        active -= 1;
        return { text: 'ok', externalSessionId: null, exitCode: 0, rateLimited: false };
      },
    };
    const reg = new AdapterRegistry({ antigravity: slow as never, claude: slow as never, opencode: slow as never, mock: slow as never });
    const core = await startLegionCore({ port: 0, host: '127.0.0.1', dbPath: ':memory:', dataDir, adapters: reg });
    try {
      const acc = core.repo.listAgents()[0];
      const a1 = core.specialistRepo.create({ name: 'A', accountId: acc.id });
      const a2 = core.specialistRepo.create({ name: 'B', accountId: acc.id });
      const ws = core.orchestrator.createWorkspace({ path: createTempDir('legion-spec-ws-'), name: 'P1' });

      await Promise.all([
        core.orchestrator.chatWithAgent(ws.id, 'm1', a1.slug),
        core.orchestrator.chatWithAgent(ws.id, 'm2', a2.slug),
      ]);
      expect(maxActive).toBe(2);

      active = 0;
      maxActive = 0;
      order.length = 0;
      await Promise.all([
        core.orchestrator.chatWithAgent(ws.id, 'x1', a1.slug),
        core.orchestrator.chatWithAgent(ws.id, 'x2', a1.slug),
      ]);
      expect(maxActive).toBe(1);
      expect(order.indexOf('end:x1')).toBeLessThan(order.indexOf('start:x2'));
    } finally {
      await core.close();
    }
  });

  it('agente con worktree trabaja en rama propia; los demás en la carpeta del proyecto', async () => {
    const repoDir = createTempGitRepo();
    const { core, mock } = await boot(() => ({ text: 'ok', externalSessionId: 's1' }));
    try {
      const acc = core.repo.listAgents()[0];
      const wt = core.specialistRepo.create({ name: 'Dev', accountId: acc.id, useWorktree: true });
      const plain = core.specialistRepo.create({ name: 'Plain', accountId: acc.id });
      const ws = core.orchestrator.createWorkspace({ path: repoDir, name: 'Git' });

      await core.orchestrator.chatWithAgent(ws.id, 'hola', wt.slug);
      await core.orchestrator.chatWithAgent(ws.id, 'hola', plain.slug);
      expect(mock.calls[0].cwd).toContain('.legion-wt');
      expect(mock.calls[1].cwd).toBe(ws.path);
    } finally {
      await core.close();
    }
  });

  it('un agente de otro proyecto no atiende mensajes de este', async () => {
    const { core } = await boot(() => ({ text: 'ok', externalSessionId: 's1' }));
    try {
      const acc = core.repo.listAgents()[0];
      const ws1 = core.orchestrator.createWorkspace({ path: createTempDir('legion-spec-ws-'), name: 'P1' });
      const ws2 = core.orchestrator.createWorkspace({ path: createTempDir('legion-spec-ws-'), name: 'P2' });
      const only1 = core.specialistRepo.create({ name: 'Solo P1', accountId: acc.id, workspaceId: ws1.id });
      await expect(core.orchestrator.chatWithAgent(ws2.id, 'hola', only1.slug)).rejects.toThrow(/proyecto/);
    } finally {
      await core.close();
    }
  });

  it('chat REST con agentId guarda el mensaje y la respuesta en el hilo', async () => {
    const { core, base } = await boot(() => ({ text: 'hola de vuelta', externalSessionId: 's1' }));
    try {
      const agent = core.specialistRepo.list()[0];
      const ws = core.orchestrator.createWorkspace({ path: createTempDir('legion-spec-ws-'), name: 'P1' });
      const res = await fetchJson<{ replyMessage: Message }>(`${base}/api/workspaces/${ws.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hola', agentId: agent.id }),
      });
      expect(res.status).toBe(200);
      expect(res.data.replyMessage.fromId).toBe(agent.slug);
      expect(res.data.replyMessage.content).toBe('hola de vuelta');
    } finally {
      await core.close();
    }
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

describe('Proyectos simultáneos', () => {
  it('un turno en curso en el proyecto A sigue y se guarda aunque se trabaje en el proyecto B', async () => {
    const slow = {
      async run(req: { cwd: string }) {
        await new Promise((r) => setTimeout(r, 150));
        return { text: `listo en ${req.cwd}`, externalSessionId: null, exitCode: 0, rateLimited: false };
      },
    };
    const reg = new AdapterRegistry({ antigravity: slow as never, claude: slow as never, opencode: slow as never, mock: slow as never });
    const core = await startLegionCore({ port: 0, host: '127.0.0.1', dbPath: ':memory:', dataDir: createTempDir('legion-spec-multi-'), adapters: reg });
    try {
      const base = `http://127.0.0.1:${core.port}`;
      const agent = core.specialistRepo.list()[0];
      const dirA = createTempDir('legion-proj-a-');
      const dirB = createTempDir('legion-proj-b-');
      const wsA = core.orchestrator.createWorkspace({ path: dirA, name: 'A' });
      const wsB = core.orchestrator.createWorkspace({ path: dirB, name: 'B' });
      const post = (id: string, message: string) =>
        fetchJson<{ replyMessage: Message }>(`${base}/api/workspaces/${id}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message, agentId: agent.id }),
        });

      const pA = post(wsA.id, 'tarea larga A');
      await new Promise((r) => setTimeout(r, 30)); // "el usuario cambia a B" mientras A sigue
      const pB = post(wsB.id, 'tarea B');
      const [rA, rB] = await Promise.all([pA, pB]);

      expect(rA.data.replyMessage.content).toContain(dirA);
      expect(rB.data.replyMessage.content).toContain(dirB);
      const histA = core.repo.listMessages(wsA.id).map((m) => m.content);
      const histB = core.repo.listMessages(wsB.id).map((m) => m.content);
      expect(histA.some((c) => c.includes(dirA))).toBe(true);
      expect(histB.some((c) => c.includes(dirA))).toBe(false);
    } finally {
      await core.close();
    }
  });
});

describe('Varios hilos en el mismo proyecto', () => {
  it('hilos aislados: historial, sesión del agente y paralelismo propios', async () => {
    let active = 0;
    let maxActive = 0;
    const calls: Array<{ prompt: string; externalSessionId: string | null }> = [];
    const slow = {
      async run(req: { prompt: string; externalSessionId: string | null }) {
        calls.push({ prompt: req.prompt, externalSessionId: req.externalSessionId });
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 60));
        active -= 1;
        return { text: 'ok', externalSessionId: req.externalSessionId ?? `s-${calls.length}`, exitCode: 0, rateLimited: false };
      },
    };
    const reg = new AdapterRegistry({ antigravity: slow as never, claude: slow as never, opencode: slow as never, mock: slow as never });
    const core = await startLegionCore({ port: 0, host: '127.0.0.1', dbPath: ':memory:', dataDir: createTempDir('legion-spec-thr-'), adapters: reg });
    try {
      const base = `http://127.0.0.1:${core.port}`;
      const agent = core.specialistRepo.list()[0];
      const ws = core.orchestrator.createWorkspace({ path: createTempDir('legion-thr-ws-'), name: 'P' });

      const threads0 = await fetchJson<{ threads: Array<{ id: string; title: string }> }>(`${base}/api/workspaces/${ws.id}/threads`);
      expect(threads0.data.threads.map((t) => t.title)).toEqual(['General']);
      const general = threads0.data.threads[0];
      const created = await fetchJson<{ thread: { id: string } }>(`${base}/api/workspaces/${ws.id}/threads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Bug login' }),
      });
      const t2 = created.data.thread;

      // Mismo agente, hilos distintos: corren en paralelo
      await Promise.all([
        core.orchestrator.chatWithAgent(ws.id, 'mensaje en general', agent.id, general.id),
        core.orchestrator.chatWithAgent(ws.id, 'mensaje en login', agent.id, t2.id),
      ]);
      expect(maxActive).toBe(2);

      // Historial aislado
      const hGeneral = core.repo.listMessages(ws.id, { threadId: general.id }).map((m) => m.content);
      const hT2 = core.repo.listMessages(ws.id, { threadId: t2.id }).map((m) => m.content);
      expect(hGeneral).toContain('mensaje en general');
      expect(hGeneral).not.toContain('mensaje en login');
      expect(hT2).toContain('mensaje en login');

      // Sesión del agente por hilo, y el contexto de un hilo no se filtra al otro
      calls.length = 0;
      await core.orchestrator.chatWithAgent(ws.id, 'segundo en login', agent.id, t2.id);
      expect(calls[0].externalSessionId).not.toBeNull();
      expect(calls[0].prompt).not.toContain('mensaje en general');

      // El hilo General no se borra; los otros sí, con sus mensajes
      const delGeneral = await fetchJson<unknown>(`${base}/api/threads/${general.id}`, { method: 'DELETE' });
      expect(delGeneral.status).toBe(400);
      const delT2 = await fetchJson<unknown>(`${base}/api/threads/${t2.id}`, { method: 'DELETE' });
      expect(delT2.status).toBe(200);
      expect(core.repo.listMessages(ws.id, { threadId: t2.id })).toHaveLength(0);
    } finally {
      await core.close();
    }
  });
});

function mock_calls_counter(prompt: string): number {
  return prompt.length;
}
