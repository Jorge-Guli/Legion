import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import {
  AcquireLockSchema,
  AddSwarmMemberSchema,
  ChatRequestSchema,
  ThreadSchema,
  CreateAgentSchema,
  CreateChannelSchema,
  CreateRouterProviderSchema,
  CreateSpecialistSchema,
  CreateSwarmSchema,
  CreateTaskSchema,
  CreateWorkspaceSchema,
  DelegateTaskSchema,
  DiscoverModelsSchema,
  DispatchDevSchema,
  HandoffRequestSchema,
  MergeWorktreeSchema,
  PostBoardMessageSchema,
  SetRouterStrategySchema,
  SwitchMemberAccountSchema,
  SwitchSpecialistAccountSchema,
  UpdateAgentSchema,
  UpdateRouterProviderSchema,
  UpdateSpecialistSchema,
  defaultModelForProvider,
  type WsEvent,
} from '@legion/shared';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { WebSocket, WebSocketServer } from 'ws';
import { detectInstalledClis, listAllCliModels } from '../adapters/discovery.js';
import type { LegionRepository } from '../db/repositories.js';
import type { RouterRepository } from '../db/router-repository.js';
import { createLegionMcpServer } from '../mcp/mcp-server.js';
import type { FreeRouterService } from '../services/free-router-service.js';
import { AccountInfoService } from '../services/account-info-service.js';
import { SkillsService } from '../services/skills-service.js';
import type { SwarmEngine } from '../services/swarm-engine.js';
import type { TeamOrchestrator } from '../services/team-orchestrator.js';

export interface LegionHttpApp {
  app: Hono;
  start: (port?: number, host?: string) => Promise<{ port: number; host: string; close: () => Promise<void> }>;
}

export function createLegionHttpApp(
  repo: LegionRepository,
  orchestrator: TeamOrchestrator,
  swarmEngine?: SwarmEngine,
  freeRouter?: FreeRouterService,
  routerRepo?: RouterRepository
): LegionHttpApp {
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Accept', 'mcp-session-id', 'Last-Event-ID'],
    })
  );

  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      service: 'legion-core',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
    })
  );

  app.get('/api/system/clis', (c) => {
    return c.json({ clis: detectInstalledClis() });
  });

  app.get('/api/system/cli-models', async (c) => {
    const refresh = c.req.query('refresh') === 'true';
    const models = await listAllCliModels(refresh);
    return c.json({ models });
  });

  app.post('/api/providers/models', async (c) => {
    const body = DiscoverModelsSchema.parse(await c.req.json());
    const base = body.baseUrl.replace(/\/+$/, '');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body.apiKey) {
      headers.Authorization = `Bearer ${body.apiKey}`;
    }

    let lastError = 'No se pudo obtener la lista de modelos';
    try {
      const res = await fetch(`${base}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
        if (Array.isArray(json.data)) {
          const models = json.data
            .map((item) => (typeof item?.id === 'string' ? item.id : null))
            .filter((id): id is string => Boolean(id));
          return c.json({ models, source: 'openai' as const });
        }
        lastError = 'Respuesta inesperada en /models';
      } else {
        lastError = `HTTP ${res.status} en ${base}/models`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (base.includes('11434') || /ollama/i.test(base)) {
      const ollamaRoot = base.replace(/\/v1$/i, '');
      try {
        const tagRes = await fetch(`${ollamaRoot}/api/tags`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(5000),
        });
        if (tagRes.ok) {
          const tagJson = (await tagRes.json()) as { models?: Array<{ name?: unknown }> };
          if (Array.isArray(tagJson.models)) {
            const models = tagJson.models
              .map((item) => (typeof item?.name === 'string' ? item.name : null))
              .filter((name): name is string => Boolean(name));
            return c.json({ models, source: 'ollama' as const });
          }
        }
        lastError = `HTTP ${tagRes.status} en ${ollamaRoot}/api/tags`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (/127\.0\.0\.1:3001|localhost:3001/i.test(base) && /fetch failed|ECONNREFUSED/i.test(lastError)) {
      lastError =
        'No hay un servidor FreeLLMAPI externo corriendo en el puerto 3001. Para usar el router integrado de Legion elegí "FreeLLMAPI Integrado (Legion)" (puerto 4780) o levantá tu FreeLLMAPI externo en :3001.';
    }

    return c.json({ models: [] as string[], error: lastError });
  });

  // --- Workspaces ---
  app.get('/api/workspaces', (c) => {
    return c.json({ workspaces: repo.listWorkspaces() });
  });

  app.post('/api/workspaces', async (c) => {
    const body = CreateWorkspaceSchema.parse(await c.req.json());
    const workspace = orchestrator.createWorkspace(body);
    return c.json({ workspace }, 201);
  });

  app.delete('/api/workspaces/:id', (c) => {
    const deleted = repo.deleteWorkspace(c.req.param('id'));
    return deleted ? c.json({ deleted: true }) : c.json({ error: 'Workspace not found' }, 404);
  });

  // --- Agents ---
  const accountInfo = new AccountInfoService();

  // Login activo + consumo/resto de una cuenta (claude: auth status + estimación local; agy: cuota oficial).
  app.get('/api/agents/:id/info', async (c) => {
    const agent = repo.getAgent(c.req.param('id'));
    if (!agent) return c.json({ error: 'Agent not found' }, 404);
    const info = await accountInfo.getInfo(agent, c.req.query('refresh') === '1');
    return c.json({ info });
  });

  app.get('/api/agents', (c) => {
    return c.json({ agents: repo.listAgents() });
  });

  app.post('/api/agents', async (c) => {
    const body = CreateAgentSchema.parse(await c.req.json());
    const agent = repo.createAgent({
      ...body,
      model: body.model ?? defaultModelForProvider(body.provider, body.endpointPreset),
    });
    orchestrator.emitWs({ type: 'agent:status', agent });
    const autoAgent = orchestrator.ensureAgentForAccount(agent);
    if (autoAgent) orchestrator.emitWs({ type: 'specialist:updated', specialist: autoAgent });
    return c.json({ agent }, 201);
  });

  app.patch('/api/agents/:id', async (c) => {
    const body = UpdateAgentSchema.parse(await c.req.json());
    const agent = repo.updateAgent(c.req.param('id'), body);
    if (!agent) return c.json({ error: 'Agent not found' }, 404);
    accountInfo.invalidate(agent.id);
    orchestrator.emitWs({ type: 'agent:status', agent });
    return c.json({ agent });
  });

  app.delete('/api/agents/:id', (c) => {
    const agentId = c.req.param('id');
    // specialists.account_id usa ON DELETE CASCADE: evitar borrar especialistas por accidente.
    const assigned = orchestrator.specialistRepo?.list().filter((sp) => sp.accountId === agentId) ?? [];
    if (assigned.length > 0) {
      return c.json(
        {
          error: `La cuenta está asignada a ${assigned.length} especialista(s) (${assigned
            .map((sp) => '@' + sp.slug)
            .join(', ')}). Reasignalos antes de eliminarla.`,
        },
        409
      );
    }
    const deleted = repo.deleteAgent(agentId);
    return deleted ? c.json({ deleted: true }) : c.json({ error: 'Agent not found' }, 404);
  });

  // --- Workspace Operations ---
  app.get('/api/workspaces/:id/messages', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const threadId = c.req.query('threadId') || undefined;
    return c.json({ messages: repo.listMessages(workspace.id, { threadId }) });
  });

  app.get('/api/workspaces/:id/threads', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    return c.json({ threads: repo.listThreads(workspace.id) });
  });

  app.post('/api/workspaces/:id/threads', async (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const body = ThreadSchema.parse(await c.req.json());
    return c.json({ thread: repo.createThread(workspace.id, body.title) }, 201);
  });

  app.patch('/api/threads/:threadId', async (c) => {
    const body = ThreadSchema.parse(await c.req.json());
    const thread = repo.renameThread(c.req.param('threadId'), body.title);
    if (!thread) return c.json({ error: 'Thread not found' }, 404);
    return c.json({ thread });
  });

  app.delete('/api/threads/:threadId', (c) => {
    try {
      const deleted = repo.deleteThread(c.req.param('threadId'));
      if (!deleted) return c.json({ error: 'Thread not found' }, 404);
      return c.json({ deleted: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/api/workspaces/:id/sessions', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    return c.json({ sessions: repo.listSessionsByWorkspace(workspace.id) });
  });

  app.get('/api/workspaces/:id/tasks', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    return c.json({ tasks: repo.listTasks(workspace.id) });
  });

  app.post('/api/workspaces/:id/tasks', async (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const body = CreateTaskSchema.parse(await c.req.json());
    const task = repo.createTask({ workspaceId: workspace.id, ...body });
    orchestrator.emitWs({ type: 'task:updated', task });
    return c.json({ task }, 201);
  });

  app.get('/api/workspaces/:id/locks', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    return c.json({ locks: repo.listLocks(workspace.id) });
  });

  app.post('/api/workspaces/:id/locks', async (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const body = AcquireLockSchema.parse(await c.req.json());
    const res = orchestrator.acquireFileLock({ workspaceId: workspace.id, ...body });
    return c.json(res, res.acquired ? 200 : 409);
  });

  app.delete('/api/workspaces/:id/locks', async (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const filePath = c.req.query('filePath');
    const agentId = c.req.query('agentId');
    if (!filePath) return c.json({ error: 'filePath query parameter required' }, 400);
    const released = orchestrator.releaseFileLock(workspace.id, filePath, agentId);
    return c.json({ released });
  });

  const skillsService = new SkillsService();

  app.get('/api/workspaces/:id/skills', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    return c.json(skillsService.list(workspace.path));
  });

  app.post('/api/workspaces/:id/skills', async (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const body = (await c.req.json()) as { name?: unknown };
    if (typeof body.name !== 'string') return c.json({ error: 'name is required' }, 400);
    try {
      return c.json({ skill: skillsService.install(workspace.path, body.name) }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/api/workspaces/:id/diffs', (c) => {
    const diffs = orchestrator.getDiffs(c.req.param('id'));
    return c.json({ diffs });
  });

  app.post('/api/workspaces/:id/chat', async (c) => {
    const body = ChatRequestSchema.parse(await c.req.json());
    const res = await orchestrator.sendHumanMessage(
      c.req.param('id'),
      body.message,
      body.agentId,
      body.threadId
    );
    return c.json(res);
  });

  app.post('/api/workspaces/:id/handoff', async (c) => {
    const body = HandoffRequestSchema.parse(await c.req.json());
    const res = await orchestrator.triggerHandoff({
      workspaceId: c.req.param('id'),
      toAgentId: body.toAgentId,
      reason: body.reason,
      injectBriefing: body.injectBriefing,
    });
    return c.json(res);
  });

  app.post('/api/workspaces/:id/dispatch', async (c) => {
    const body = DispatchDevSchema.parse(await c.req.json());
    const res = await orchestrator.dispatchDev({
      workspaceId: c.req.param('id'),
      agentId: body.agentId,
      prompt: body.prompt,
      taskTitle: body.taskTitle,
      fromAgentId: body.fromAgentId,
    });
    return c.json(res);
  });

  app.post('/api/workspaces/:id/merge', async (c) => {
    const body = MergeWorktreeSchema.parse(await c.req.json());
    const res = orchestrator.mergeDevWorktree(c.req.param('id'), body.agentId);
    return c.json(res, res.merged ? 200 : 409);
  });

  // --- Swarm Board Engine (v0.2) ---
  const requireSwarm = () => {
    if (!swarmEngine) throw new Error('SwarmEngine is not initialized');
    return swarmEngine;
  };

  app.get('/api/workspaces/:id/swarms', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    return c.json({ swarms: requireSwarm().listSwarms(workspace.id) });
  });

  app.post('/api/workspaces/:id/swarms', async (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const body = CreateSwarmSchema.parse(await c.req.json());
    const swarm = requireSwarm().createSwarm(workspace.id, body.title, body.maxTurns);
    return c.json({ swarm }, 201);
  });

  app.get('/api/swarms/:swarmId', (c) => {
    const snapshot = requireSwarm().getSwarmSnapshot(c.req.param('swarmId'));
    if (!snapshot) return c.json({ error: 'Swarm not found' }, 404);
    return c.json(snapshot);
  });

  app.post('/api/swarms/:swarmId/members', async (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const body = AddSwarmMemberSchema.parse(await c.req.json());
    const member = engine.addMember(swarmId, body);
    return c.json({ member }, 201);
  });

  app.post('/api/swarms/:swarmId/members/:name/switch-account', async (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const body = SwitchMemberAccountSchema.parse(await c.req.json());
    const member = engine.switchMemberAccount(swarmId, c.req.param('name'), body.newAgentId, body.reason);
    return c.json({ member });
  });

  app.delete('/api/swarms/:swarmId/members/:name', (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const member = engine.killMember(swarmId, c.req.param('name'));
    return c.json({ member });
  });

  app.post('/api/swarms/:swarmId/messages', async (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const body = PostBoardMessageSchema.parse(await c.req.json());
    const message = engine.postMessage(swarmId, {
      authorName: body.authorName ?? 'human',
      authorAgentId: body.authorAgentId ?? null,
      text: body.text,
      channel: body.channel,
    });
    return c.json({ message }, 201);
  });

  app.post('/api/swarms/:swarmId/channels', async (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const body = CreateChannelSchema.parse(await c.req.json());
    const channel = engine.createChannel(swarmId, body.name, body.topic);
    return c.json({ channel }, 201);
  });

  app.post('/api/swarms/:swarmId/pause', (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const swarm = engine.pauseSwarm(swarmId);
    return c.json({ swarm });
  });

  app.post('/api/swarms/:swarmId/resume', (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const swarm = engine.resumeSwarm(swarmId);
    return c.json({ swarm });
  });

  app.post('/api/swarms/:swarmId/check-stall', (c) => {
    const engine = requireSwarm();
    const swarmId = c.req.param('swarmId');
    if (!engine.getSwarmSnapshot(swarmId)) return c.json({ error: 'Swarm not found' }, 404);
    const res = engine.checkStall(swarmId);
    return c.json(res);
  });

  // --- Built-in Free Pool Router (v0.3) ---
  const requireRouter = () => {
    if (!freeRouter || !routerRepo) throw new Error('FreeRouterService is not initialized');
    return { freeRouter, routerRepo };
  };

  app.get('/v1/models', (c) => {
    const { freeRouter: router } = requireRouter();
    return c.json(router.listModels());
  });

  app.post('/v1/chat/completions', async (c) => {
    const { freeRouter: router } = requireRouter();
    const body = (await c.req.json()) as Record<string, unknown>;
    return router.proxyChatCompletions(body);
  });

  app.get('/api/router', (c) => {
    const { freeRouter: router } = requireRouter();
    return c.json(router.getStatus());
  });

  app.post('/api/router/providers', async (c) => {
    const { routerRepo: rRepo } = requireRouter();
    const body = CreateRouterProviderSchema.parse(await c.req.json());
    const provider = rRepo.createProvider(body);
    return c.json({ provider }, 201);
  });

  app.patch('/api/router/providers/:id', async (c) => {
    const { routerRepo: rRepo } = requireRouter();
    const body = UpdateRouterProviderSchema.parse(await c.req.json());
    const provider = rRepo.updateProvider(c.req.param('id'), body);
    if (!provider) return c.json({ error: 'Router provider not found' }, 404);
    return c.json({ provider });
  });

  app.delete('/api/router/providers/:id', (c) => {
    const { routerRepo: rRepo } = requireRouter();
    const deleted = rRepo.deleteProvider(c.req.param('id'));
    return deleted ? c.json({ deleted: true }) : c.json({ error: 'Router provider not found' }, 404);
  });

  app.post('/api/router/strategy', async (c) => {
    const { routerRepo: rRepo, freeRouter: router } = requireRouter();
    const body = SetRouterStrategySchema.parse(await c.req.json());
    const strategy = rRepo.setStrategy(body.strategy);
    return c.json({ strategy, status: router.getStatus() });
  });

  app.post('/api/router/providers/:id/reset-cooldown', (c) => {
    const { routerRepo: rRepo } = requireRouter();
    const provider = rRepo.resetCooldown(c.req.param('id'));
    if (!provider) return c.json({ error: 'Router provider not found' }, 404);
    return c.json({ provider });
  });

  // --- Hermes 2-Layer Specialists (v0.4) ---
  const requireSpecialists = () => {
    if (!orchestrator.specialistRepo) throw new Error('SpecialistRepository is not initialized');
    return orchestrator.specialistRepo;
  };

  app.get('/api/specialists', (c) => {
    return c.json({ specialists: requireSpecialists().list() });
  });

  app.post('/api/specialists', async (c) => {
    const sRepo = requireSpecialists();
    const body = CreateSpecialistSchema.parse(await c.req.json());
    if (!repo.getAgent(body.accountId)) {
      return c.json({ error: `Account not found: ${body.accountId}` }, 404);
    }
    if (body.slug && sRepo.getBySlug(body.slug)) {
      return c.json({ error: `Specialist slug already exists: ${body.slug}` }, 400);
    }
    const specialist = sRepo.create(body);
    orchestrator.emitWs({ type: 'specialist:updated', specialist });
    return c.json({ specialist }, 201);
  });

  app.patch('/api/specialists/:id', async (c) => {
    const sRepo = requireSpecialists();
    const body = UpdateSpecialistSchema.parse(await c.req.json());
    if (body.accountId && !repo.getAgent(body.accountId)) {
      return c.json({ error: `Account not found: ${body.accountId}` }, 404);
    }
    const specialist = sRepo.update(c.req.param('id'), body);
    if (!specialist) return c.json({ error: 'Specialist not found' }, 404);
    orchestrator.emitWs({ type: 'specialist:updated', specialist });
    return c.json({ specialist });
  });

  app.delete('/api/specialists/:id', (c) => {
    const sRepo = requireSpecialists();
    const id = c.req.param('id');
    const existing = sRepo.get(id);
    if (!existing) return c.json({ error: 'Specialist not found' }, 404);
    if (existing.isPrimary) {
      return c.json({ error: 'Cannot delete primary specialist (@legion).' }, 400);
    }
    const deleted = sRepo.delete(id);
    if (deleted) {
      orchestrator.emitWs({ type: 'specialist:deleted', specialistId: id });
    }
    return c.json({ deleted });
  });

  app.post('/api/workspaces/:id/specialists/:specialistId/switch-account', async (c) => {
    const body = SwitchSpecialistAccountSchema.parse(await c.req.json());
    const res = orchestrator.switchSpecialistAccount(
      c.req.param('id'),
      c.req.param('specialistId'),
      body.accountId,
      body.reason
    );
    return c.json(res);
  });

  app.post('/api/workspaces/:id/delegate', async (c) => {
    const body = DelegateTaskSchema.parse(await c.req.json());
    const res = await orchestrator.delegateTask({
      workspaceId: c.req.param('id'),
      specialistSlug: body.specialistSlug,
      prompt: body.prompt,
      taskTitle: body.taskTitle,
      fromSlug: body.fromSlug,
    });
    return c.json(res);
  });

  // --- Integrated MCP endpoint (stateless Web Standard Streamable HTTP) ---
  app.all('/mcp', async (c) => {
    const workspaceId = c.req.query('workspaceId');
    const agentId = c.req.query('agentId');
    const swarmId = c.req.query('swarmId');
    const memberName = c.req.query('memberName');
    const mcpServer = createLegionMcpServer(
      repo,
      orchestrator,
      { workspaceId, agentId, swarmId, memberName },
      swarmEngine
    );
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await mcpServer.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await transport.close().catch(() => {});
      await mcpServer.close().catch(() => {});
    }
  });

  app.onError((err, c) => {
    const message = err instanceof Error ? err.message : String(err);
    let status: 400 | 404 | 500 = 500;
    if (
      err.name === 'ZodError' ||
      /cannot delete primary|already exists|invalid/i.test(message)
    ) {
      status = 400;
    } else if (/not found/i.test(message)) {
      status = 404;
    }
    return c.json({ error: message }, status);
  });

  const start = (port = 4780, host = '127.0.0.1') =>
    new Promise<{ port: number; host: string; close: () => Promise<void> }>((resolveStart) => {
      const server = serve(
        {
          fetch: app.fetch,
          port,
          hostname: host,
        },
        (info) => {
          const wss = new WebSocketServer({ server: server as unknown as Server, path: '/ws' });
          const onWsEvent = (event: WsEvent) => {
            const payload = JSON.stringify(event);
            for (const client of wss.clients) {
              if (client.readyState === WebSocket.OPEN) {
                client.send(payload);
              }
            }
          };
          orchestrator.on('ws', onWsEvent);
          swarmEngine?.on('ws', onWsEvent);

          const close = () =>
            new Promise<void>((resolveClose) => {
              orchestrator.off('ws', onWsEvent);
              swarmEngine?.off('ws', onWsEvent);
              wss.close(() => {
                server.close(() => resolveClose());
              });
            });

          resolveStart({ port: info.port, host, close });
        }
      );
    });

  return { app, start };
}
