import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CHATS_WORKSPACE_ID, type AgentProfile, type ChatSession, type CliInfo, type Message, type Workspace } from '@legion/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';
import { startLegionCore } from '../index.js';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  return (await res.json()) as T;
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('HTTP API Server', () => {
  it('serves health, CLI discovery, workspaces, sessions and chat', async () => {
    const wsDir = mkdtempSync(join(tmpdir(), 'legion-api-ws-'));
    const dataDir = mkdtempSync(join(tmpdir(), 'legion-api-data-'));
    tempDirs.push(wsDir, dataDir);

    const mock = new MockAdapter();
    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      dataDir,
      adapters: new AdapterRegistry({
        antigravity: mock,
        claude: mock,
        opencode: mock,
        qwen: mock,
        mock,
      }),
    });

    try {
      const base = `http://127.0.0.1:${core.port}`;

      const health = await fetchJson<{ ok: boolean }>(`${base}/api/health`);
      expect(health.ok).toBe(true);

      const clis = await fetchJson<{ clis: CliInfo[] }>(`${base}/api/system/clis`);
      expect(Array.isArray(clis.clis)).toBe(true);
      expect(clis.clis.map((c) => c.provider)).toEqual(['antigravity', 'claude', 'opencode', 'codex', 'qwen']);

      const wsRes = await fetchJson<{ workspace: Workspace }>(`${base}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: wsDir, name: 'API WS' }),
      });
      expect(wsRes.workspace.mode).toBe('folder');

      const listed = await fetchJson<{ sessions: ChatSession[] }>(`${base}/api/workspaces/${wsRes.workspace.id}/sessions`);
      expect(listed.sessions).toEqual([]);
      const created = await fetchJson<{ session: ChatSession }>(`${base}/api/workspaces/${wsRes.workspace.id}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const sessions = [created.session];

      // Chats: workspace interno, no se borra; GET /api/sessions trae las de todos los proyectos
      const all = await fetchJson<{ workspaces: Workspace[] }>(`${base}/api/workspaces`);
      expect(all.workspaces.map((w) => w.id)).toContain(CHATS_WORKSPACE_ID);
      const del = await fetch(`${base}/api/workspaces/${CHATS_WORKSPACE_ID}`, { method: 'DELETE' });
      expect(del.status).toBe(400);
      const chat = await fetchJson<{ session: ChatSession }>(`${base}/api/workspaces/${CHATS_WORKSPACE_ID}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const everything = await fetchJson<{ sessions: ChatSession[] }>(`${base}/api/sessions`);
      expect(everything.sessions.map((s) => s.id).sort()).toEqual([created.session.id, chat.session.id].sort());

      const chatRes = await fetchJson<{ replyMessage: Message }>(`${base}/api/sessions/${sessions[0].id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Hola', accountId: 'claude-dev-1' }),
      });
      expect(chatRes.replyMessage).toMatchObject({ role: 'assistant', accountId: 'claude-dev-1', model: 'sonnet' });

      // `/mcp` es solo el MCP de sesiones hijas, con el token de un turno vivo; los endpoints de agentes/swarm ya no existen
      expect((await fetch(`${base}/mcp`, { method: 'POST' })).status).toBe(401);
      expect((await fetch(`${base}/api/specialists`)).status).toBe(404);
    } finally {
      await core.close();
    }
  });

  it('does not let the built-in FreeLLMAPI account be deleted or renamed', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'legion-api-data-'));
    tempDirs.push(dataDir);
    const mock = new MockAdapter();
    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      dataDir,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, qwen: mock, mock }),
    });
    try {
      const base = `http://127.0.0.1:${core.port}`;
      const json = { 'Content-Type': 'application/json' };
      const created = await fetchJson<{ agent: AgentProfile }>(`${base}/api/agents`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          name: 'Gratis (FreeLLMAPI)',
          provider: 'qwen',
          endpointPreset: 'freellmapi',
          baseUrl: 'http://127.0.0.1/v1',
          model: 'auto',
        }),
      });
      const id = created.agent.id;

      const del = await fetch(`${base}/api/agents/${id}`, { method: 'DELETE' });
      expect(del.status).toBe(400);
      const rename = await fetch(`${base}/api/agents/${id}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ name: 'Otra' }),
      });
      expect(rename.status).toBe(400);
      const repoint = await fetch(`${base}/api/agents/${id}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ endpointPreset: 'openrouter' }),
      });
      expect(repoint.status).toBe(400);

      // Cambiar el modelo (o guardar el mismo nombre) sí se puede.
      const model = await fetch(`${base}/api/agents/${id}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ name: 'Gratis (FreeLLMAPI)', model: 'auto' }),
      });
      expect(model.status).toBe(200);
      const agents = await fetchJson<{ agents: AgentProfile[] }>(`${base}/api/agents`);
      expect(agents.agents.find((a) => a.id === id)?.name).toBe('Gratis (FreeLLMAPI)');

      // La favorita se puede marcar y desmarcar, también en la cuenta Gratis.
      const other = await fetchJson<{ agent: AgentProfile }>(`${base}/api/agents`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ name: 'Claude', provider: 'claude', model: 'sonnet' }),
      });
      expect(other.agent.favorite).toBe(false);
      const fav = await fetchJson<{ agent: AgentProfile }>(`${base}/api/agents/${other.agent.id}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ favorite: true }),
      });
      expect(fav.agent.favorite).toBe(true);
      const favFree = await fetch(`${base}/api/agents/${id}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ favorite: false }),
      });
      expect(favFree.status).toBe(200);
      expect(((await favFree.json()) as { agent: AgentProfile }).agent.favorite).toBe(false);
    } finally {
      await core.close();
    }
  });

  it('migrates legacy v0.1 agents table idempotently, hides raw apiKey, and discovers models via POST /api/providers/models', async () => {
    const dbDir = mkdtempSync(join(tmpdir(), 'legion-mig-db-'));
    const dataDir = mkdtempSync(join(tmpdir(), 'legion-mig-data-'));
    tempDirs.push(dbDir, dataDir);
    const dbPath = join(dbDir, 'legacy.db');

    // Simulate legacy v0.1 DB without base_url, api_key, endpoint_preset
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
      CREATE TABLE agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        config_dir TEXT,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO agents VALUES ('legacy-1', 'Legacy Agent', 'claude', 'sonnet', NULL, 'dev', 'ready', NULL, '2026-01-01', '2026-01-01');
    `);
    rawDb.close();

    // Idempotent migration on openDatabase
    const migratedDb = openDatabase(dbPath);
    const migRepo = new LegionRepository(migratedDb);
    const legacy = migRepo.getAgent('legacy-1');
    expect(legacy?.baseUrl).toBeNull();
    expect(legacy?.hasApiKey).toBe(false);
    expect(legacy?.endpointPreset).toBeNull();
    migratedDb.close();

    // Local mock OpenAI / Ollama HTTP server
    let seenAuth = '';
    const mockProvider = createServer((req, res) => {
      seenAuth = String(req.headers.authorization || '');
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'qwen2.5-coder:14b' }] }));
        return;
      }
      if (req.url === '/ollama/v1/models') {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      if (req.url === '/ollama/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'llama3.2:latest' }, { name: 'qwen2.5-coder:7b' }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockProvider.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockProvider.address() as { port: number };
    const mockProviderUrl = `http://127.0.0.1:${addr.port}`;

    const mock = new MockAdapter();
    const core = await startLegionCore({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      dataDir,
      seedDefaultAgents: false,
      adapters: new AdapterRegistry({ antigravity: mock, claude: mock, opencode: mock, qwen: mock, mock }),
    });

    try {
      const base = `http://127.0.0.1:${core.port}`;

      // Create agent with endpointPreset, baseUrl, apiKey
      const created = await fetchJson<{ agent: AgentProfile & Record<string, unknown> }>(`${base}/api/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'OpenRouter DeepSeek',
          provider: 'qwen',
          model: 'deepseek/deepseek-chat',
          baseUrl: 'https://openrouter.ai/api/v1',
          apiKey: 'sk-or-secret-xyz',
          endpointPreset: 'openrouter',
          role: 'dev',
        }),
      });
      expect(created.agent.baseUrl).toBe('https://openrouter.ai/api/v1');
      expect(created.agent.endpointPreset).toBe('openrouter');
      expect(created.agent.hasApiKey).toBe(true);
      expect('apiKey' in created.agent).toBe(false);

      // GET /api/agents never leaks raw apiKey
      const listRes = await fetchJson<{ agents: Array<AgentProfile & Record<string, unknown>> }>(`${base}/api/agents`);
      const fetched = listRes.agents.find((a) => a.id === created.agent.id)!;
      expect(fetched.hasApiKey).toBe(true);
      expect(fetched.baseUrl).toBe('https://openrouter.ai/api/v1');
      expect(fetched.endpointPreset).toBe('openrouter');
      expect('apiKey' in fetched).toBe(false);
      expect(core.repo.getAgentApiKey(created.agent.id)).toBe('sk-or-secret-xyz');

      // Discover OpenAI-compatible /v1/models
      const openaiModels = await fetchJson<{ models: string[]; source: string }>(`${base}/api/providers/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: `${mockProviderUrl}/v1`, apiKey: 'test-key-99' }),
      });
      expect(seenAuth).toBe('Bearer test-key-99');
      expect(openaiModels).toMatchObject({ models: ['deepseek-chat', 'qwen2.5-coder:14b'] });

      // Discover Ollama /api/tags fallback
      const ollamaModels = await fetchJson<{ models: string[]; source: string }>(`${base}/api/providers/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: `${mockProviderUrl}/ollama/v1` }),
      });
      expect(ollamaModels).toMatchObject({ models: ['llama3.2:latest', 'qwen2.5-coder:7b'] });

      // GET /api/system/cli-models returns structured provider model lists
      const cliModelsRes = await fetchJson<{
        models: { antigravity: Array<{ id: string; label: string }>; claude: Array<{ id: string; label: string }>; opencode: Array<{ id: string; label: string }> };
      }>(`${base}/api/system/cli-models`);
      expect(cliModelsRes.models.antigravity.length).toBeGreaterThan(0);
      expect(cliModelsRes.models.claude.some((m) => m.id === 'sonnet')).toBe(true);
    } finally {
      await core.close();
      await new Promise<void>((resolve) => mockProvider.close(() => resolve()));
    }
  });
});
