import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentProfile, CliModelOption, FreeLlmApiStatus } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';
import { FREELLMAPI_ACCOUNT_ID } from '../services/freellmapi-service.js';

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
createServer((req, res) => {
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
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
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
      expect(status.state).toBe('running');
      expect(configs()[0].admin.email).toBe('legion@legion.local'); // cierra la ventana de alta sin código

      // La cuenta aparece sola y lista solo los modelos que algún proveedor sirve ahora.
      const account = (await json<{ agents: AgentProfile[] }>(`${base}/api/agents`)).agents.find((a) => a.id === FREELLMAPI_ACCOUNT_ID);
      expect(account).toMatchObject({ name: 'Gratis (FreeLLMAPI)', provider: 'opencode', model: 'auto', endpointPreset: 'freellmapi' });
      const models = await json<{ models: CliModelOption[] }>(`${base}/api/agents/${FREELLMAPI_ACCOUNT_ID}/models`);
      expect(models.models.map((m) => m.id)).toEqual(['auto', 'pausado']);

      // Una cuenta de agregador nueva le pasa su clave (reinicio).
      const { agent: groq } = await json<{ agent: AgentProfile }>(`${base}/api/agents`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Groq', provider: 'opencode', endpointPreset: 'groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'gsk-1' }),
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
