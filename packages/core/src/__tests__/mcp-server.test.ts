import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunRequest, RunResult } from '../adapters/types.js';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';
import { Hono } from 'hono';
import type { AgentProfile, CliModelOption } from '@legion/shared';
import { registerMcpRoute } from '../server/mcp-server.js';
import { McpTokens } from '../services/mcp-tokens.js';
import type { CatalogResult } from '../services/model-catalog.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

type Handler = (req: RunRequest) => Promise<Partial<RunResult>> | Partial<RunResult>;

/** Llama al MCP de Legion igual que lo haría un CLI. */
async function rpc(url: string, token: string | null, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function callTool(req: RunRequest, name: string, args: Record<string, unknown> = {}) {
  const res = await rpc(req.mcp!.url, req.mcp!.token, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  const json = (await res.json()) as { result: { content: { type: string; text: string }[]; isError?: boolean } };
  return json.result;
}

async function boot(handler: Handler) {
  const mock = new MockAdapter(handler);
  const core = await startLegionCore({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    dataDir: createTempDir('legion-data-'),
    seedDefaultAgents: false,
    adapters: new AdapterRegistry({ mock }),
  });
  const ws = core.sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P1' });
  core.repo.createAgent({ id: 'ag', name: 'Antigravity', provider: 'mock', model: 'gemini' });
  core.repo.createAgent({ id: 'cl', name: 'Claude', provider: 'mock', model: 'sonnet' });
  core.repo.createAgent({ id: 'cx', name: 'Codex', provider: 'mock', model: 'gpt' });
  const parent = core.repo.createSession({ workspaceId: ws.id, accountId: 'ag', permissionMode: 'auto' });
  const mcpUrl = `http://127.0.0.1:${core.port}/mcp`;
  return { core, mock, ws, parent, mcpUrl };
}

describe('Servidor MCP de Legion', () => {
  it('initialize y tools/list', async () => {
    let init: any;
    let list: any;
    const t = await boot(async (req) => {
      if (req.mcp) {
        const r1 = await rpc(req.mcp.url, req.mcp.token, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
        });
        expect(r1.headers.get('content-type')).toContain('application/json');
        init = await r1.json();
        list = await (await rpc(req.mcp.url, req.mcp.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
      }
      return { text: 'ok' };
    });
    try {
      await t.core.sessions.send(t.parent.id, { message: 'hola' });
      expect(t.mock.calls[0].mcp).toMatchObject({ name: 'legion', url: t.mcpUrl });
      expect(init).toMatchObject({ jsonrpc: '2.0', id: 1 });
      expect(init.result.protocolVersion).toBe('2025-03-26');
      expect(init.result.serverInfo.name).toBe('legion');
      expect(init.result.capabilities.tools).toBeDefined();
      const tools = list.result.tools as { name: string; description: string; inputSchema: any }[];
      expect(tools.map((x) => x.name)).toEqual([
        'legion_listar_cuentas',
        'legion_abrir_sesion_hija',
        'legion_estado_hijas',
      ]);
      for (const tool of tools) expect(tool.inputSchema.type).toBe('object');
      const open = tools.find((x) => x.name === 'legion_abrir_sesion_hija')!;
      expect(open.inputSchema.required).toEqual(['cuenta', 'tarea']);
      expect(open.inputSchema.properties.permisos.enum).toEqual(['plan', 'auto', 'bypass']);
      expect(open.description).toMatch(/segundo plano/);
      expect(tools[0].description).toMatch(/subagentes/);
      expect(Object.keys(tools[0].inputSchema.properties).sort()).toEqual(['buscar', 'cuenta']);
      expect(tools[0].inputSchema.required).toBeUndefined();
      expect(open.inputSchema.properties.modelo.description).toMatch(/legion_listar_cuentas/);
    } finally {
      await t.core.close();
    }
  });

  it('sin token o con token vencido → 401', async () => {
    let token = '';
    let during = 0;
    const t = await boot(async (req) => {
      token = req.mcp!.token;
      during = (await rpc(req.mcp!.url, token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status;
      return { text: 'ok' };
    });
    try {
      await t.core.sessions.send(t.parent.id, { message: 'hola' });
      expect(during).toBe(200);
      const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
      expect((await rpc(t.mcpUrl, null, ping)).status).toBe(401);
      expect((await rpc(t.mcpUrl, 'inventado', ping)).status).toBe(401);
      // Review Focus 5: el CLI reusa el token del turno que ya terminó.
      expect((await rpc(t.mcpUrl, token, ping)).status).toBe(401);
    } finally {
      await t.core.close();
    }
  });

  it('legion_listar_cuentas excluye la cuenta propia e incluye modelos y estado', async () => {
    let result: any;
    const t = await boot(async (req) => {
      if (req.mcp) result = await callTool(req, 'legion_listar_cuentas');
      return { text: 'ok' };
    });
    try {
      await t.core.sessions.send(t.parent.id, { message: 'hola' });
      expect(result.isError).toBeFalsy();
      const accounts = JSON.parse(result.content[0].text);
      expect(accounts.map((a: any) => a.id).sort()).toEqual(['cl', 'cx']);
      for (const a of accounts) {
        expect(Object.keys(a).sort()).toEqual([
          'cantidadModelos',
          'estado',
          'id',
          'modeloPorDefecto',
          'modelos',
          'nombre',
          'proveedor',
        ]);
        expect(a.estado).toBe('ready');
        expect(Array.isArray(a.modelos)).toBe(true);
      }
      expect(accounts.find((a: any) => a.id === 'cl')).toMatchObject({ nombre: 'Claude', proveedor: 'mock' });
    } finally {
      await t.core.close();
    }
  });

  it('legion_abrir_sesion_hija desde el turno crea la hija y la principal recibe el aviso', async () => {
    let opened: any;
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl') return { text: 'Hecho: landing lista' };
      if (req.mcp && !opened) {
        opened = await callTool(req, 'legion_abrir_sesion_hija', { cuenta: 'Claude', tarea: 'Implementá la landing' });
      }
      return { text: 'delegado' };
    });
    try {
      await t.core.sessions.send(t.parent.id, { message: 'Quiero una landing' });
      expect(opened.isError).toBeFalsy();
      const data = JSON.parse(opened.content[0].text);
      expect(data).toMatchObject({ account: 'Claude', permissionMode: 'auto' });
      const child = t.core.repo.getSession(data.id)!;
      expect(child).toMatchObject({ parentSessionId: t.parent.id, accountId: 'cl', childTask: 'Implementá la landing' });

      await vi.waitFor(() =>
        expect(t.core.repo.listMessages(t.parent.id).filter((m) => m.origin === 'child_report')).toHaveLength(1)
      );
      const report = t.core.repo.listMessages(t.parent.id).find((m) => m.origin === 'child_report')!;
      expect(report.content).toContain('Hecho: landing lista');
      await vi.waitFor(() => expect(t.core.sessions.isQueuedOrRunning(t.parent.id)).toBe(false));
      expect(t.core.repo.getSession(data.id)?.childStatus).toBe('terminada');
      // La hija no recibe el MCP (sin nietas).
      expect(t.mock.calls.find((c) => c.agent.id === 'cl')!.mcp).toBeUndefined();
    } finally {
      await t.core.close();
    }
  });

  it('misma cuenta con otras mayúsculas → isError con el mensaje exacto', async () => {
    let result: any;
    const t = await boot(async (req) => {
      if (req.mcp) result = await callTool(req, 'legion_abrir_sesion_hija', { cuenta: 'ANTIGRAVITY', tarea: 'x' });
      return { text: 'ok' };
    });
    try {
      await t.core.sessions.send(t.parent.id, { message: 'hola' });
      expect(result).toEqual({
        content: [{ type: 'text', text: 'Es tu misma cuenta: para otro modelo de tu cuenta usá tus propios subagentes.' }],
        isError: true,
      });
      expect(t.core.repo.listChildSessions(t.parent.id)).toHaveLength(0);
    } finally {
      await t.core.close();
    }
  });

  it('la cuenta del turno sigue siendo la propia aunque el usuario cambie la cuenta de la sesión a mitad del turno', async () => {
    let own: any;
    let switched: any;
    let t!: Awaited<ReturnType<typeof boot>>;
    t = await boot(async (req) => {
      if (req.mcp && !own) {
        t.core.sessions.updateSession(t.parent.id, { accountId: 'cl' });
        own = await callTool(req, 'legion_abrir_sesion_hija', { cuenta: 'Antigravity', tarea: 'x' });
        switched = await callTool(req, 'legion_abrir_sesion_hija', { cuenta: 'Claude', tarea: 'y' });
      }
      return { text: 'ok' };
    });
    try {
      await t.core.sessions.send(t.parent.id, { message: 'hola' });
      const same = 'Es tu misma cuenta: para otro modelo de tu cuenta usá tus propios subagentes.';
      expect(own).toEqual({ content: [{ type: 'text', text: same }], isError: true });
      expect(switched).toEqual({ content: [{ type: 'text', text: same }], isError: true });
      expect(t.core.repo.listChildSessions(t.parent.id)).toHaveLength(0);
    } finally {
      await t.core.close();
    }
  });

  it('legion_estado_hijas lista la hija con estado y resultado', async () => {
    let state: any;
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl') return { text: 'Resumen de la hija' };
      if (req.mcp && req.prompt.trimEnd().endsWith('estado')) state = await callTool(req, 'legion_estado_hijas');
      return { text: 'ok' };
    });
    try {
      const child = t.core.children.open({
        parentSessionId: t.parent.id,
        account: 'cl',
        task: 'Revisá',
        permissionMode: 'plan',
      });
      await vi.waitFor(() => expect(t.core.repo.getSession(child.id)?.childStatus).toBe('terminada'));
      await vi.waitFor(() => expect(t.core.sessions.isQueuedOrRunning(t.parent.id)).toBe(false));
      await t.core.sessions.send(t.parent.id, { message: 'estado' });
      expect(state.isError).toBeFalsy();
      const list = JSON.parse(state.content[0].text);
      expect(list).toEqual([
        expect.objectContaining({ id: child.id, account: 'Claude', status: 'terminada', result: 'Resumen de la hija' }),
      ]);
    } finally {
      await t.core.close();
    }
  });

  it('GET /mcp → 405; notificación sin id → 202 sin cuerpo; método desconocido → -32601', async () => {
    let notif: Response | undefined;
    let notifBody = '';
    let unknown: any;
    const t = await boot(async (req) => {
      if (req.mcp) {
        notif = await rpc(req.mcp.url, req.mcp.token, { jsonrpc: '2.0', method: 'notifications/initialized' });
        notifBody = await notif.text();
        unknown = await (await rpc(req.mcp.url, req.mcp.token, { jsonrpc: '2.0', id: 7, method: 'nada' })).json();
      }
      return { text: 'ok' };
    });
    try {
      expect((await fetch(t.mcpUrl)).status).toBe(405);
      await t.core.sessions.send(t.parent.id, { message: 'hola' });
      expect(notif!.status).toBe(202);
      expect(notifBody).toBe('');
      expect(unknown).toMatchObject({ jsonrpc: '2.0', id: 7, error: { code: -32601 } });
    } finally {
      await t.core.close();
    }
  });

  it('al arrancar, el daemon marca interrumpidas las hijas que quedaron activas', async () => {
    const dataDir = createTempDir('legion-data-');
    const dbPath = join(dataDir, 'legion.db');
    const opts = { port: 0, host: '127.0.0.1', dbPath, dataDir, seedDefaultAgents: false };
    const first = await startLegionCore({ ...opts, adapters: new AdapterRegistry({ mock: new MockAdapter() }) });
    const ws = first.sessions.createWorkspace({ path: createTempDir('legion-ws-'), name: 'P1' });
    first.repo.createAgent({ id: 'cl', name: 'Claude', provider: 'mock', model: 'sonnet' });
    const parent = first.repo.createSession({ workspaceId: ws.id });
    const child = first.repo.createSession({
      workspaceId: ws.id,
      accountId: 'cl',
      parentSessionId: parent.id,
      childTask: 'x',
      childStatus: 'corriendo',
    });
    await first.close();
    const second = await startLegionCore({ ...opts, adapters: new AdapterRegistry({ mock: new MockAdapter() }) });
    try {
      expect(second.repo.getSession(child.id)?.childStatus).toBe('interrumpida');
    } finally {
      await second.close();
    }
  });

  it('POST /api/sessions/:id/cancel detiene una hija en cola', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const t = await boot(async (req) => {
      if (req.agent.id === 'cl') await held;
      return { text: 'ok' };
    });
    try {
      t.core.children.open({ parentSessionId: t.parent.id, account: 'cl', task: 'primera' });
      const second = t.core.children.open({ parentSessionId: t.parent.id, account: 'cx', task: 'segunda' });
      expect(second.status).toBe('en_cola');
      const res = await fetch(`http://127.0.0.1:${t.core.port}/api/sessions/${second.id}/cancel`, { method: 'POST' });
      expect(await res.json()).toEqual({ cancelled: true });
      expect(t.core.repo.getSession(second.id)?.childStatus).toBe('detenida');
      release();
      await vi.waitFor(() => expect(t.core.sessions.isQueuedOrRunning(t.parent.id)).toBe(false));
    } finally {
      await t.core.close();
    }
  });

  describe('legion_listar_cuentas con catálogos grandes', () => {
    /** MCP con un catálogo falso por cuenta, llamado con el token de `accountId` en la sesión principal. */
    async function withCatalog(listModels: (agent: AgentProfile) => Promise<CatalogResult>) {
      const t = await boot(() => ({ text: 'ok' }));
      const tokens = new McpTokens();
      const app = new Hono();
      registerMcpRoute(app, { tokens, children: t.core.children, repo: t.core.repo, listModels, catalogTimeoutMs: 50 });
      const call = async (accountId: string, args: Record<string, unknown> = {}) => {
        const token = tokens.issue({ sessionId: t.parent.id, accountId });
        const res = await app.request('/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'legion_listar_cuentas', arguments: args },
          }),
        });
        const json = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
        return json.result;
      };
      return { t, call };
    }

    const many = (n: number): CliModelOption[] =>
      Array.from({ length: n }, (_, i) => ({ id: `vendor/modelo-${i}`, label: `Modelo número ${i}`, free: i % 2 === 0 }));

    it('500 modelos por cuenta: respuesta compacta, bajo 10 KB, 20 ids que incluyen el por defecto', async () => {
      const { t, call } = await withCatalog(async () => ({ models: many(500) }));
      try {
        t.core.repo.updateAgent('cl', { model: 'vendor/modelo-321' });
        const result = await call('ag');
        expect(result.isError).toBeFalsy();
        const text = result.content[0].text;
        expect(text.length).toBeLessThan(10_000);
        expect(text).not.toContain('\n');
        const accounts = JSON.parse(text);
        const claude = accounts.find((a: any) => a.id === 'cl');
        expect(claude).toMatchObject({
          nombre: 'Claude',
          proveedor: 'mock',
          estado: 'ready',
          modeloPorDefecto: 'vendor/modelo-321',
          cantidadModelos: 500,
        });
        expect(claude.modelos).toHaveLength(20);
        expect(claude.modelos.every((m: unknown) => typeof m === 'string')).toBe(true);
        expect(claude.modelos).toContain('vendor/modelo-321');
        expect(claude.modelos.slice(0, 19)).toEqual(many(19).map((m) => m.id));
        const codex = accounts.find((a: any) => a.id === 'cx');
        expect(codex.modelos).toEqual(many(20).map((m) => m.id));
      } finally {
        await t.core.close();
      }
    });

    it('cuenta devuelve esa cuenta con la lista completa; buscar filtra por id', async () => {
      const { t, call } = await withCatalog(async () => ({ models: many(500) }));
      try {
        const full = JSON.parse((await call('ag', { cuenta: 'claude' })).content[0].text);
        expect(full).toMatchObject({ id: 'cl', nombre: 'Claude', cantidadModelos: 500 });
        expect(full.modelos).toHaveLength(500);
        expect(full.modelos[0]).toEqual({ id: 'vendor/modelo-0', gratis: true });
        expect(full.modelos[1]).toEqual({ id: 'vendor/modelo-1', gratis: false });

        const found = JSON.parse((await call('ag', { cuenta: 'cx', buscar: 'MODELO-49' })).content[0].text);
        expect(found.id).toBe('cx');
        expect(found.modelos.map((m: any) => m.id)).toEqual([
          'vendor/modelo-49',
          ...Array.from({ length: 10 }, (_, i) => `vendor/modelo-49${i}`),
        ]);

        const own = await call('ag', { cuenta: 'Antigravity' });
        expect(own.isError).toBe(true);
      } finally {
        await t.core.close();
      }
    });

    it('una cuenta cuyo catálogo falla o no responde no hace fallar ni trabar la lista', async () => {
      const { t, call } = await withCatalog(async (agent) => {
        if (agent.id === 'cl') throw new Error('catálogo caído');
        if (agent.id === 'cx') return new Promise<CatalogResult>(() => undefined);
        return { models: many(3) };
      });
      try {
        t.core.repo.createAgent({ id: 'qw', name: 'Gratis', provider: 'mock', model: 'auto' });
        const started = Date.now();
        const result = await call('ag');
        expect(Date.now() - started).toBeLessThan(2000);
        expect(result.isError).toBeFalsy();
        const accounts = JSON.parse(result.content[0].text);
        const byId = Object.fromEntries(accounts.map((a: any) => [a.id, a]));
        expect(byId.cl).toMatchObject({ cantidadModelos: null, modelos: [], error: 'catálogo caído' });
        expect(byId.cx).toMatchObject({ cantidadModelos: null, modelos: [] });
        expect(typeof byId.cx.error).toBe('string');
        expect(byId.qw).toMatchObject({ cantidadModelos: 3, modelos: many(3).map((m) => m.id) });
      } finally {
        await t.core.close();
      }
    });

    it('excluye la cuenta del token y la cuenta actual de la sesión principal', async () => {
      const { t, call } = await withCatalog(async () => ({ models: [] }));
      try {
        // La sesión principal es de Antigravity; el turno que llama corre con Claude (el usuario cambió de cuenta).
        const accounts = JSON.parse((await call('cl')).content[0].text);
        expect(accounts.map((a: any) => a.id)).toEqual(['cx']);
      } finally {
        await t.core.close();
      }
    });
  });
});
