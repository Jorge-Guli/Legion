import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentProfile, CliModelOption, FreeLlmApiStatus } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';
import { FREELLMAPI_ACCOUNT_ID, keyedProvidersFirst } from '../services/freellmapi-service.js';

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

/**
 * FreeLLMAPI falso: hace lo que Legion espera del real. Crea su base con la clave única en `settings`,
 * guarda la config declarativa que recibió, escucha en HOST/PORT y responde /v1 con esa clave.
 */
const FAKE_SERVER = `
import { DatabaseSync } from 'node:sqlite';
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
const db = new DatabaseSync(process.env.FREEAPI_DB_PATH);
db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)");
db.exec("INSERT OR IGNORE INTO settings VALUES ('unified_api_key', 'freellmapi-unified-123')");
appendFileSync(process.env.FREEAPI_DB_PATH + '.configs', process.env.FREEAPI_CONFIG_JSON + '\\n');
appendFileSync(process.env.FREEAPI_DB_PATH + '.update-check', String(process.env.FREELLMAPI_UPDATE_CHECK) + '\\n');
const admin = JSON.parse(process.env.FREEAPI_CONFIG_JSON).admin;
// Proveedores sin clave ya prendidos (como una instalación que los sumó sola).
const keys = [
  { id: 1, platform: 'aihorde', keyless: true, enabled: true },
  { id: 2, platform: 'ovh', keyless: true, enabled: true },
  { id: 3, platform: 'groq', keyless: false, enabled: true },
];
// Cadena de respaldo: un proveedor sin clave adelante de uno con clave.
let fallback = [
  { modelDbId: 1, platform: 'aihorde', modelId: 'a', priority: 1, enabled: true },
  { modelDbId: 2, platform: 'groq', modelId: 'g1', priority: 2, enabled: true },
  { modelDbId: 3, platform: 'ovh', modelId: 'o', priority: 3, enabled: true },
  { modelDbId: 4, platform: 'groq', modelId: 'g2', priority: 4, enabled: false },
];
const send = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
const readJson = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b ? JSON.parse(b) : {})); });
createServer(async (req, res) => {
  if (req.url === '/__keys') return send(res, 200, keys);
  if (req.url === '/__fallback') return send(res, 200, fallback);
  if (req.url === '/api/auth/login') {
    const body = await readJson(req);
    return body.email === admin.email && body.password === admin.password ? send(res, 200, { token: 'tok' }) : send(res, 401, {});
  }
  if (req.url.startsWith('/api/')) {
    if (req.headers.authorization !== 'Bearer tok') return send(res, 401, {});
    if (req.method === 'GET' && req.url === '/api/keys') return send(res, 200, keys);
    if (req.method === 'POST' && req.url === '/api/keys/keyless-available/enable') return send(res, 200, { enabled: [] });
    if (req.method === 'GET' && req.url === '/api/fallback') return send(res, 200, [...fallback].sort((a, b) => a.priority - b.priority));
    if (req.method === 'PUT' && req.url === '/api/fallback') {
      const body = await readJson(req);
      fallback = fallback.map((r) => {
        const u = body.find((x) => x.modelDbId === r.modelDbId);
        return u ? { ...r, priority: u.priority, enabled: u.enabled } : r;
      });
      return send(res, 200, { success: true });
    }
    const id = Number(req.url.slice('/api/keys/'.length));
    if (req.method === 'PATCH' && id) {
      const key = keys.find((k) => k.id === id);
      key.enabled = (await readJson(req)).enabled;
      return send(res, 200, { success: true });
    }
    return send(res, 404, {});
  }
  if (req.headers.authorization !== 'Bearer freellmapi-unified-123') { res.writeHead(401); return res.end(); }
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ data: [
      { id: 'auto', available: true, supported_parameters: ['tools'] },
      { id: 'sin-clave', available: false, supported_parameters: ['tools'] },
      { id: 'pausado', available: true, supported_parameters: ['tools'] },
    ] }));
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const { model } = JSON.parse(body);
    if (model === 'pausado') {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: '2 keys are paused by provider free limits', type: 'rate_limit_error', retryAtMs: Date.now() + 60000, pausedKeyCount: 2 } }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'hola desde ' + model } }] }));
  });
}).listen(Number(process.env.PORT), process.env.HOST);
`;

describe('Orden de la cadena de FreeLLMAPI', () => {
  it('pone los proveedores con clave antes que los sin clave y conserva el orden dentro de cada grupo', () => {
    const rows = [
      { modelDbId: 10, platform: 'kilo', priority: 5, enabled: true },
      { modelDbId: 11, platform: 'openrouter', priority: 7, enabled: true },
      { modelDbId: 12, platform: 'ovh', priority: 6, enabled: false },
      { modelDbId: 13, platform: 'google', priority: 1, enabled: true },
    ];
    expect(keyedProvidersFirst(rows, new Set(['kilo', 'ovh']))).toEqual([
      { modelDbId: 13, priority: 1, enabled: true },
      { modelDbId: 11, priority: 2, enabled: true },
      { modelDbId: 10, priority: 3, enabled: true },
      { modelDbId: 12, priority: 4, enabled: false },
    ]);
  });

  it('no cambia nada si ya están en orden', () => {
    const rows = [
      { modelDbId: 1, platform: 'groq', priority: 1, enabled: true },
      { modelDbId: 2, platform: 'kilo', priority: 2, enabled: true },
    ];
    expect(keyedProvidersFirst(rows, new Set(['kilo']))).toBeNull();
  });
});

describe('FreeLLMAPI integrado', () => {
  it('arranca con Legion, recibe las claves de las cuentas, crea su cuenta y corta los 429 con su detalle', async () => {
    const serverPath = join(tempDir('legion-fla-bundle-'), 'server.mjs');
    writeFileSync(serverPath, FAKE_SERVER);
    const dataDir = tempDir('legion-fla-data-');
    const mock = new MockAdapter();
    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(dataDir, 'legion.db'),
      dataDir,
      seedDefaultAgents: false,
      freellmapi: true,
      freellmapiServerPath: serverPath,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, qwen: mock, mock }),
    });
    const base = `http://127.0.0.1:${core.port}`;
    const configs = () =>
      readFileSync(join(dataDir, 'freellmapi', 'freeapi.db.configs'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as { admin: { email: string }; keys: Array<{ platform: string; key: string; enabled: boolean }> });
    try {
      await core.freellmapi.start();
      let { status } = await json<{ status: FreeLlmApiStatus }>(`${base}/api/freellmapi`);
      expect(status.error).toBeNull();
      expect(status.state).toBe('running');
      // Legion trae su propio FreeLLMAPI: nunca le pregunta a GitHub por actualizaciones.
      expect(readFileSync(join(dataDir, 'freellmapi', 'freeapi.db.update-check'), 'utf8').trim()).toBe('off');
      expect(configs()[0].admin.email).toBe('legion@legion.local'); // cierra la ventana de alta sin código

      // Primero los proveedores con clave: los sin clave pasan al final de la cadena, sin cambiar lo prendido.
      const chain = await json<Array<{ modelDbId: number; priority: number; enabled: boolean }>>(`http://127.0.0.1:${status.port}/__fallback`);
      expect([...chain].sort((a, b) => a.priority - b.priority).map((r) => [r.modelDbId, r.enabled])).toEqual([
        [2, true],
        [4, false],
        [1, true],
        [3, true],
      ]);

      // Los proveedores sin clave ven los prompts: apagados hasta que el usuario los sume (por la API del panel).
      const fakeKeys = async () =>
        json<Array<{ platform: string; enabled: boolean }>>(`http://127.0.0.1:${status.port}/__keys`);
      expect(status.keyless).toEqual({ enabled: false, active: [] });
      expect((await fakeKeys()).map((k) => [k.platform, k.enabled])).toEqual([['aihorde', false], ['ovh', false], ['groq', true]]);
      status = (await json<{ status: FreeLlmApiStatus }>(`${base}/api/freellmapi/keyless`, { method: 'POST', body: JSON.stringify({ enabled: true }) })).status;
      expect(status.keyless).toEqual({ enabled: true, active: ['aihorde', 'ovh'] });
      expect((await fakeKeys()).every((k) => k.enabled)).toBe(true);
      await json(`${base}/api/freellmapi/keyless`, { method: 'POST', body: JSON.stringify({ enabled: false }) });
      expect((await fakeKeys()).map((k) => k.enabled)).toEqual([false, false, true]);

      // La cuenta aparece sola y lista solo los modelos que algún proveedor sirve ahora.
      const account = (await json<{ agents: AgentProfile[] }>(`${base}/api/agents`)).agents.find((a) => a.endpointPreset === 'freellmapi');
      expect(account).toMatchObject({ name: 'Gratis (FreeLLMAPI)', provider: 'qwen', model: 'auto', endpointPreset: 'freellmapi' });
      const models = await json<{ models: CliModelOption[] }>(`${base}/api/agents/${FREELLMAPI_ACCOUNT_ID}/models`);
      expect(models.models.map((m) => m.id)).toEqual(['auto', 'pausado']);

      // Una cuenta de agregador nueva le pasa su clave (reinicio).
      const { agent: groq } = await json<{ agent: AgentProfile }>(`${base}/api/agents`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Groq', provider: 'qwen', endpointPreset: 'groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'gsk-1' }),
      });
      await core.freellmapi.start();
      expect(configs().at(-1)!.keys).toEqual([{ platform: 'groq', key: 'gsk-1', label: 'legion:Groq', enabled: true }]);
      status = (await json<{ status: FreeLlmApiStatus }>(`${base}/api/freellmapi`)).status;
      expect(status.keys).toEqual([{ accountId: groq.id, accountName: 'Groq', platform: 'groq' }]);

      // El CLI le habla al proxy de cuentas; Legion usa la URL y la clave única del FreeLLMAPI de ahora.
      const { workspace } = await json<{ workspace: { id: string } }>(`${base}/api/workspaces`, {
        method: 'POST',
        body: JSON.stringify({ path: tempDir('legion-fla-ws-') }),
      });
      const { session } = await json<{ session: { id: string } }>(`${base}/api/workspaces/${workspace.id}/sessions`, {
        method: 'POST',
        body: JSON.stringify({ accountId: FREELLMAPI_ACCOUNT_ID, model: 'auto' }),
      });
      await json(`${base}/api/sessions/${session.id}/messages`, { method: 'POST', body: JSON.stringify({ message: 'hola' }) });
      const call = mock.calls.at(-1)!;
      expect(call.agent.baseUrl).toBe(`${base}/v1/accounts/${FREELLMAPI_ACCOUNT_ID}`);
      const proxy = (model: string) =>
        fetch(`${call.agent.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${call.apiKey}` },
          body: JSON.stringify({ model, messages: [] }),
        });
      expect(await (await proxy('auto')).json()).toMatchObject({ choices: [{ message: { content: 'hola desde auto' } }] });
      const paused = await proxy('pausado');
      expect(paused.status).toBe(400);
      const { error } = (await paused.json()) as { error: { message: string } };
      expect(error.message).toMatch(/2 clave\(s\) en pausa.*vuelve a las \d\d:\d\d.*"auto"/);

      // Borrar la cuenta apaga su clave en FreeLLMAPI (la config no borra).
      await fetch(`${base}/api/agents/${groq.id}`, { method: 'DELETE' });
      await core.freellmapi.start();
      expect(configs().at(-1)!.keys).toEqual([{ platform: 'groq', key: 'gsk-1', label: 'legion:quitada', enabled: false }]);
    } finally {
      await core.close();
    }
  });
});
