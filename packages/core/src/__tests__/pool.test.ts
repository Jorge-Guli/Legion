import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentProfile, CliModelOption, RouterProviderEntry } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';
import { startLegionCore } from '../index.js';
import { SecretBox } from '../security/crypto.js';
import { toModelOption } from '../services/model-catalog.js';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  return (await res.json()) as T;
}

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });

describe('Catálogo de modelos', () => {
  it('marca gratis por precio 0, sufijo :free, tier gratuito o modelo local, y lee si admite herramientas', () => {
    const base = 'https://openrouter.ai/api/v1';
    expect(
      toModelOption({ id: 'qwen/qwen3-coder', name: 'Qwen3 Coder', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }, 'openrouter', base)
    ).toEqual({ id: 'qwen/qwen3-coder', label: 'Qwen3 Coder', free: true, tools: true });
    expect(toModelOption({ id: 'x/y:free', supported_parameters: ['temperature'] }, 'openrouter', base)).toMatchObject({ free: true, tools: false });
    expect(toModelOption({ id: 'anthropic/claude', pricing: { prompt: '0.000003', completion: '0.000015' } }, 'openrouter', base)).toMatchObject({
      free: false,
      tools: null,
    });
    expect(toModelOption({ id: 'llama-3.3-70b' }, 'groq', 'https://api.groq.com/openai/v1')?.free).toBe(true);
    expect(toModelOption({ id: 'deepseek-chat' }, 'deepseek', 'https://api.deepseek.com/v1')?.free).toBe(false);
    expect(toModelOption({ id: 'mi-modelo' }, 'custom', 'http://localhost:1234/v1')?.free).toBe(true);
  });
});

describe('Claves de las cuentas', () => {
  it('se guardan cifradas y las viejas en texto plano se cifran al arrancar', () => {
    const db = openDatabase(':memory:');
    const box = new SecretBox();
    const repo = new LegionRepository(db, box);
    const a = repo.createAgent({ name: 'OR', provider: 'opencode', model: 'auto', baseUrl: 'https://x/v1', apiKey: 'sk-secreta' });
    const raw = (db.prepare('SELECT api_key FROM agents WHERE id = ?').get(a.id) as { api_key: string }).api_key;
    expect(raw).toMatch(/^v1:/);
    expect(raw).not.toContain('sk-secreta');
    expect(repo.getAgentApiKey(a.id)).toBe('sk-secreta');

    db.prepare('UPDATE agents SET api_key = ? WHERE id = ?').run('sk-vieja', a.id);
    expect(repo.getAgentApiKey(a.id)).toBe('sk-vieja');
    expect(repo.encryptPlainApiKeys()).toBe(1);
    expect((db.prepare('SELECT api_key FROM agents WHERE id = ?').get(a.id) as { api_key: string }).api_key).toMatch(/^v1:/);
    expect(repo.getAgentApiKey(a.id)).toBe('sk-vieja');
    expect(repo.encryptPlainApiKeys()).toBe(0);
  });
});

describe('Pool "Modelos gratis"', () => {
  it('suma modelos de una conexión, cambia al siguiente si uno falla y usa la clave actual de la conexión', async () => {
    const seen: Array<{ model: string; auth: string }> = [];
    const upstream = createServer(async (req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'pago/grande', pricing: { prompt: '0.00001', completion: '0.00002' }, supported_parameters: ['tools'] },
              { id: 'a/sin-cuota:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
              { id: 'b/sin-tools:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: [] },
              { id: 'c/anda:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
            ],
          })
        );
        return;
      }
      if (req.url === '/v1/chat/completions') {
        const body = JSON.parse(await readBody(req)) as { model: string };
        seen.push({ model: body.model, auth: String(req.headers.authorization ?? '') });
        if (body.model === 'a/sin-cuota:free') {
          res.writeHead(429, { 'Retry-After': '30' });
          res.end('rate limited');
        } else if (body.model === 'b/sin-tools:free') {
          res.writeHead(404);
          res.end('No endpoints found that support tool use');
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: `hola desde ${body.model}` } }] }));
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', () => r()));
    const upstreamUrl = `http://127.0.0.1:${(upstream.address() as { port: number }).port}/v1`;

    const mock = new MockAdapter();
    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir('legion-pool-'), 'legion.db'),
      dataDir: tempDir('legion-pool-data-'),
      seedDefaultAgents: false,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
    });
    const base = `http://127.0.0.1:${core.port}`;
    try {
      const { agent: conn } = await json<{ agent: AgentProfile }>(`${base}/api/agents`, {
        method: 'POST',
        body: JSON.stringify({ name: 'OpenRouter', provider: 'opencode', endpointPreset: 'openrouter', baseUrl: upstreamUrl, apiKey: 'sk-1' }),
      });

      const listed = await json<{ models: CliModelOption[] }>(`${base}/api/agents/${conn.id}/models`);
      expect(listed.models.map((m) => [m.id, m.free, m.tools])).toEqual([
        ['a/sin-cuota:free', true, true],
        ['b/sin-tools:free', true, false],
        ['c/anda:free', true, true],
        ['pago/grande', false, true],
      ]);

      let poolAccount: AgentProfile | undefined;
      for (const model of ['a/sin-cuota:free', 'b/sin-tools:free', 'c/anda:free']) {
        const res = await json<{ provider: RouterProviderEntry; poolAccount: AgentProfile }>(`${base}/api/router/pool`, {
          method: 'POST',
          body: JSON.stringify({ agentId: conn.id, model }),
        });
        expect(res.provider).toMatchObject({ agentId: conn.id, model, hasApiKey: false });
        poolAccount = res.poolAccount;
      }
      expect(poolAccount).toMatchObject({ name: 'Modelos gratis', provider: 'opencode', endpointPreset: 'legion_free_pool', model: 'auto' });
      // Sumar dos veces el mismo modelo no lo duplica, ni crea otra cuenta.
      await json(`${base}/api/router/pool`, { method: 'POST', body: JSON.stringify({ agentId: conn.id, model: 'c/anda:free' }) });
      const agents = await json<{ agents: AgentProfile[] }>(`${base}/api/agents`);
      expect(agents.agents.filter((a) => a.endpointPreset === 'legion_free_pool')).toHaveLength(1);

      const poolModels = await json<{ models: CliModelOption[] }>(`${base}/api/agents/${poolAccount!.id}/models`);
      expect(poolModels.models.map((m) => m.id)).toEqual(['auto', 'a/sin-cuota:free', 'b/sin-tools:free', 'c/anda:free']);

      const chat = await json<{ choices: Array<{ message: { content: string } }> }>(`${base}/v1/chat/completions`, {
        method: 'POST',
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hola' }], tools: [] }),
      });
      expect(chat.choices[0].message.content).toBe('hola desde c/anda:free');
      expect(seen.map((s) => s.model)).toEqual(['a/sin-cuota:free', 'b/sin-tools:free', 'c/anda:free']);
      expect(seen.every((s) => s.auth === 'Bearer sk-1')).toBe(true);

      const status = await json<{ providers: RouterProviderEntry[] }>(`${base}/api/router`);
      const byModel = Object.fromEntries(status.providers.map((p) => [p.model, p]));
      expect(byModel['a/sin-cuota:free'].cooldownUntil).not.toBeNull(); // sin cuota: descansa
      expect(byModel['b/sin-tools:free'].cooldownUntil).toBeNull(); // no sirve para este pedido, pero no se castiga

      // Cambiar la clave de la conexión cambia la que usa el pool.
      await json(`${base}/api/agents/${conn.id}`, { method: 'PATCH', body: JSON.stringify({ apiKey: 'sk-2' }) });
      seen.length = 0;
      await json(`${base}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'c/anda:free', messages: [] }) });
      expect(seen).toEqual([{ model: 'c/anda:free', auth: 'Bearer sk-2' }]);

      // Borrar la conexión saca sus modelos del pool.
      await fetch(`${base}/api/agents/${conn.id}`, { method: 'DELETE' });
      expect((await json<{ providers: RouterProviderEntry[] }>(`${base}/api/router`)).providers).toEqual([]);
    } finally {
      await core.close();
      upstream.close();
    }
  });
});

describe('Proxy de cuentas de agregador', () => {
  it('el CLI pasa por Legion con una clave efímera y un 429 corta el turno con un error que no se reintenta', async () => {
    const seen: Array<{ model: string; auth: string }> = [];
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readBody(req)) as { model: string };
      seen.push({ model: body.model, auth: String(req.headers.authorization ?? '') });
      if (body.model === 'saturado:free') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'rate limit exceeded, too many requests' } }));
      } else if (body.model === 'roto') {
        res.writeHead(503);
        res.end('overloaded');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
      }
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', () => r()));
    const upstreamUrl = `http://127.0.0.1:${(upstream.address() as { port: number }).port}/v1`;

    const mock = new MockAdapter();
    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir('legion-proxy-'), 'legion.db'),
      dataDir: tempDir('legion-proxy-data-'),
      seedDefaultAgents: false,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
    });
    const base = `http://127.0.0.1:${core.port}`;
    try {
      const { agent: conn } = await json<{ agent: AgentProfile }>(`${base}/api/agents`, {
        method: 'POST',
        body: JSON.stringify({ name: 'OpenRouter', provider: 'opencode', endpointPreset: 'openrouter', baseUrl: upstreamUrl, apiKey: 'sk-real' }),
      });
      const { workspace } = await json<{ workspace: { id: string } }>(`${base}/api/workspaces`, {
        method: 'POST',
        body: JSON.stringify({ path: tempDir('legion-proxy-ws-') }),
      });
      const { session } = await json<{ session: { id: string } }>(`${base}/api/workspaces/${workspace.id}/sessions`, {
        method: 'POST',
        body: JSON.stringify({ accountId: conn.id, model: 'anda' }),
      });
      await json(`${base}/api/sessions/${session.id}/messages`, { method: 'POST', body: JSON.stringify({ message: 'hola' }) });

      // El CLI recibe la URL del proxy y una clave efímera, nunca la clave real.
      const call = mock.calls.at(-1)!;
      expect(call.agent.baseUrl).toBe(`${base}/v1/accounts/${conn.id}`);
      expect(call.apiKey).toMatch(/^[0-9a-f]{48}$/);
      const proxy = (model: string, auth = `Bearer ${call.apiKey}`) =>
        fetch(`${call.agent.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: auth },
          body: JSON.stringify({ model, messages: [] }),
        });

      const ok = await proxy('anda');
      expect(ok.status).toBe(200);
      expect(seen.at(-1)).toEqual({ model: 'anda', auth: 'Bearer sk-real' });

      // Sin la clave efímera no se puede usar la clave de la cuenta.
      expect((await proxy('anda', 'Bearer otra')).status).toBe(401);

      // 429 y 5xx: 400 con un mensaje propio, sin las palabras que opencode toma como "reintentar".
      for (const model of ['saturado:free', 'roto']) {
        const res = await proxy(model);
        expect(res.status).toBe(400);
        const { error } = (await res.json()) as { error: { message: string } };
        expect(error.message).toContain(model);
        expect(error.message).not.toMatch(/rate limit|too many requests|overloaded/i);
      }
      // El último corte queda guardado para mostrarlo en el chat si el CLI termina sin contar por qué.
      expect(core.freeRouter.takeError(conn.id, 0)).toContain('roto');
      expect(core.freeRouter.takeError(conn.id, 0)).toBeNull();
    } finally {
      await core.close();
      upstream.close();
    }
  });
});
