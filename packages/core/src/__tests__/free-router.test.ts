import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentProfile, RouterProviderEntry, RouterStatus } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { startLegionCore } from '../index.js';
import { SecretBox } from '../security/crypto.js';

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

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

describe('Built-in Free Pool Router (v0.3)', () => {
  it('encrypts API keys with AES-256-GCM and persists master key in dataDir', () => {
    const dataDir = createTempDir('legion-crypto-');
    const box1 = SecretBox.fromDataDir(dataDir, false);
    const encrypted = box1.encrypt('sk-super-secret-value-123');
    expect(encrypted).not.toContain('sk-super-secret-value-123');
    expect(encrypted.startsWith('v1:')).toBe(true);

    // Reload from same dataDir and verify decryption
    const box2 = SecretBox.fromDataDir(dataDir, false);
    expect(box2.decrypt(encrypted)).toBe('sk-super-secret-value-123');
  });

  it('auto-fails over from 429 provider A (with Retry-After) to 200 provider B and hides encrypted keys', async () => {
    const dataDir = createTempDir('legion-router-data-');
    const dbPath = join(dataDir, 'legion.db');

    let serverAHits = 0;
    const serverBPayloads: Array<Record<string, unknown>> = [];
    let serverBAuth = '';

    const serverA = createServer((req, res) => {
      if (req.url === '/v1/chat/completions') {
        serverAHits += 1;
        res.writeHead(429, {
          'Content-Type': 'application/json',
          'Retry-After': '30',
        });
        res.end(JSON.stringify({ error: { message: 'rate limit exceeded' } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const serverB = createServer((req, res) => {
      if (req.url === '/v1/chat/completions') {
        serverBAuth = String(req.headers.authorization || '');
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          serverBPayloads.push(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'chatcmpl-mock-b',
              object: 'chat.completion',
              model: parsed.model,
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Hola desde Provider B' },
                  finish_reason: 'stop',
                },
              ],
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await Promise.all([
      new Promise<void>((r) => serverA.listen(0, '127.0.0.1', () => r())),
      new Promise<void>((r) => serverB.listen(0, '127.0.0.1', () => r())),
    ]);
    const portA = (serverA.address() as { port: number }).port;
    const portB = (serverB.address() as { port: number }).port;

    const mock = new MockAdapter();
    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      dataDir,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, mock }),
    });

    try {
      const base = `http://127.0.0.1:${core.port}`;

      // Verify seeded legion-free-pool points to live /v1 port
      const agentsRes = await fetchJson<{ agents: AgentProfile[] }>(`${base}/api/agents`);
      const freePoolAgent = agentsRes.data.agents.find((a) => a.id === 'legion-free-pool');
      expect(freePoolAgent?.baseUrl).toBe(`${base}/v1`);
      expect(freePoolAgent?.endpointPreset).toBe('legion_free_pool');

      // Sin modelos: error final (400) que el CLI no reintenta
      const emptyRes = await fetchJson<{ error: { message: string } }>(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      });
      expect(emptyRes.status).toBe(400);
      expect(emptyRes.data.error.message).toMatch(/no tiene modelos activos/);

      // Register Provider A (priority 1, hits 429) and Provider B (priority 2, returns 200)
      const provA = await fetchJson<{ provider: RouterProviderEntry }>(`${base}/api/router/providers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Groq Primary',
          preset: 'groq',
          baseUrl: `http://127.0.0.1:${portA}/v1`,
          model: 'llama-3.3-70b-versatile',
          apiKey: 'sk-secret-provider-a',
          priority: 1,
        }),
      });
      expect(provA.status).toBe(201);
      expect(provA.data.provider.hasApiKey).toBe(true);

      const provB = await fetchJson<{ provider: RouterProviderEntry }>(`${base}/api/router/providers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'OpenRouter Backup',
          preset: 'openrouter',
          baseUrl: `http://127.0.0.1:${portB}/v1`,
          model: 'deepseek/deepseek-r1:free',
          apiKey: 'sk-secret-provider-b',
          priority: 2,
        }),
      });
      expect(provB.status).toBe(201);

      // Verify SQLite does NOT store plaintext API keys
      const rawRow = core.db
        .prepare('SELECT api_key_enc FROM router_providers WHERE id = ?')
        .get(provA.data.provider.id) as { api_key_enc: string };
      expect(rawRow.api_key_enc).not.toContain('sk-secret-provider-a');
      expect(rawRow.api_key_enc.startsWith('v1:')).toBe(true);

      // GET /v1/models lists 'auto' + registered models
      const modelsRes = await fetchJson<{ object: string; data: Array<{ id: string }> }>(`${base}/v1/models`);
      expect(modelsRes.status).toBe(200);
      expect(modelsRes.data.object).toBe('list');
      expect(modelsRes.data.data.map((m) => m.id)).toEqual(
        expect.arrayContaining(['auto', 'llama-3.3-70b-versatile', 'deepseek/deepseek-r1:free'])
      );

      // Proxy chat completion with model: "auto" -> A returns 429, auto-fails over to B
      const chatRes = await fetchJson<{
        model: string;
        choices: Array<{ message: { content: string } }>;
      }>(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'auto',
          messages: [{ role: 'user', content: 'Hola pool' }],
        }),
      });

      expect(chatRes.status).toBe(200);
      expect(chatRes.data.choices[0].message.content).toBe('Hola desde Provider B');
      expect(serverAHits).toBe(1);
      expect(serverBAuth).toBe('Bearer sk-secret-provider-b');
      expect(serverBPayloads[0]?.model).toBe('deepseek/deepseek-r1:free');

      // Inspect GET /api/router -> no leaked secrets, A in cooldown with errorCount: 1, B requestCount: 1
      const statusRes = await fetchJson<RouterStatus>(`${base}/api/router`);
      expect(statusRes.status).toBe(200);
      const serialized = JSON.stringify(statusRes.data);
      expect(serialized).not.toContain('sk-secret-provider-a');
      expect(serialized).not.toContain('sk-secret-provider-b');

      const stateA = statusRes.data.providers.find((p) => p.id === provA.data.provider.id)!;
      const stateB = statusRes.data.providers.find((p) => p.id === provB.data.provider.id)!;
      expect(stateA.errorCount).toBe(1);
      expect(stateA.cooldownUntil).toBeTruthy();
      expect(Date.parse(stateA.cooldownUntil!)).toBeGreaterThan(Date.now() + 20_000);
      expect(stateB.requestCount).toBe(1);
      expect(stateB.avgLatencyMs).not.toBeNull();
      expect(statusRes.data.activeCount).toBe(1);
      expect(statusRes.data.coolingDownCount).toBe(1);

      // Update strategy & reset cooldown
      const stratRes = await fetchJson<{ strategy: string }>(`${base}/api/router/strategy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy: 'balanced' }),
      });
      expect(stratRes.data.strategy).toBe('balanced');

      const resetRes = await fetchJson<{ provider: RouterProviderEntry }>(
        `${base}/api/router/providers/${provA.data.provider.id}/reset-cooldown`,
        { method: 'POST' }
      );
      expect(resetRes.data.provider.cooldownUntil).toBeNull();

      // Update & delete provider
      const patchRes = await fetchJson<{ provider: RouterProviderEntry }>(
        `${base}/api/router/providers/${provA.data.provider.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: false }),
        }
      );
      expect(patchRes.data.provider.enabled).toBe(false);

      const delRes = await fetchJson<{ deleted: boolean }>(
        `${base}/api/router/providers/${provA.data.provider.id}`,
        { method: 'DELETE' }
      );
      expect(delRes.data.deleted).toBe(true);
    } finally {
      await core.close();
      await Promise.all([
        new Promise<void>((r) => serverA.close(() => r())),
        new Promise<void>((r) => serverB.close(() => r())),
      ]);
    }
  });
});
