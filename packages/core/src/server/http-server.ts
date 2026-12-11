import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import {
  AddPoolModelSchema,
  ApprovalDecisionSchema,
  CreateAgentSchema,
  CreateRouterProviderSchema,
  CreateSessionSchema,
  CreateWorkspaceSchema,
  DiscoverModelsSchema,
  SendMessageSchema,
  SetRouterStrategySchema,
  UpdateAgentSchema,
  UpdateRouterProviderSchema,
  UpdateSessionSchema,
  UpdateWorkspaceSchema,
  defaultModelForProvider,
  type CliModelOption,
  type WsEvent,
} from '@legion/shared';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { WebSocket, WebSocketServer } from 'ws';
import { detectInstalledClis, listAllCliModels, listCliModels } from '../adapters/discovery.js';
import { listEndpointModels } from '../services/model-catalog.js';
import type { LegionRepository } from '../db/repositories.js';
import type { RouterRepository } from '../db/router-repository.js';
import type { AgentEndpointResolver, FreeRouterService } from '../services/free-router-service.js';
import type { FreeLlmApiService } from '../services/freellmapi-service.js';
import { AccountInfoService } from '../services/account-info-service.js';
import { SkillsService } from '../services/skills-service.js';
import type { SessionService } from '../services/session-service.js';

export interface LegionHttpApp {
  app: Hono;
  start: (port?: number, host?: string) => Promise<{ port: number; host: string; close: () => Promise<void> }>;
}

export function createLegionHttpApp(
  repo: LegionRepository,
  sessions: SessionService,
  freeRouter?: FreeRouterService,
  routerRepo?: RouterRepository,
  opts: {
    /** Clave efímera del proxy de cuentas (`/v1/accounts/:id`). */
    proxyToken?: string;
    /** URL y clave actuales de una cuenta (la de FreeLLMAPI cambia con su puerto). */
    resolveEndpoint?: AgentEndpointResolver;
    freellmapi?: FreeLlmApiService;
  } = {}
): LegionHttpApp {
  const { proxyToken, freellmapi } = opts;
  const resolveEndpoint: AgentEndpointResolver =
    opts.resolveEndpoint ??
    ((agentId) => {
      const agent = repo.getAgent(agentId);
      return agent?.baseUrl ? { baseUrl: agent.baseUrl, apiKey: repo.getAgentApiKey(agentId) } : null;
    });
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Accept'],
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
    const result = await listEndpointModels({ baseUrl: body.baseUrl, apiKey: body.apiKey, refresh: true });
    return c.json({ models: result.models.map((m) => m.id), details: result.models, error: result.error });
  });

  // --- Workspaces ---
  app.get('/api/workspaces', (c) => {
    return c.json({ workspaces: sessions.listWorkspaces() });
  });

  app.post('/api/workspaces', async (c) => {
    const body = CreateWorkspaceSchema.parse(await c.req.json());
    const workspace = sessions.createWorkspace(body);
    return c.json({ workspace }, 201);
  });

  app.patch('/api/workspaces/:id', async (c) => {
    const body = UpdateWorkspaceSchema.parse(await c.req.json());
    const workspace = repo.setWorkspaceExtraDirs(c.req.param('id'), body.extraDirs);
    return workspace ? c.json({ workspace }) : c.json({ error: 'Workspace not found' }, 404);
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

  // Modelos que se pueden elegir en una sesión con esta cuenta, marcando los gratis y los que admiten herramientas.
  app.get('/api/agents/:id/models', async (c) => {
    const agent = repo.getAgent(c.req.param('id'));
    if (!agent) return c.json({ error: 'Agent not found' }, 404);
    const refresh = c.req.query('refresh') === 'true';
    if (agent.endpointPreset === 'legion_free_pool') {
      const pool = (routerRepo?.listProviders() ?? []).filter((p) => p.enabled);
      const models: CliModelOption[] = [
        { id: 'auto', label: 'Automático: el pool elige y cambia si uno se queda sin cuota', free: true, tools: null },
        ...pool.map((p) => ({ id: p.model, label: `${p.model} · ${p.name}`, free: true, tools: null })),
      ];
      return c.json({ models });
    }
    if (agent.baseUrl) {
      const endpoint = resolveEndpoint(agent.id);
      if (!endpoint) {
        const state = freellmapi?.status();
        return c.json({ models: [], error: state?.error ?? 'FreeLLMAPI todavía está arrancando.' });
      }
      const result = await listEndpointModels({
        baseUrl: endpoint.baseUrl,
        apiKey: endpoint.apiKey,
        preset: agent.endpointPreset,
        refresh,
      });
      return c.json(result);
    }
    if (agent.provider === 'mock') return c.json({ models: [] });
    return c.json({ models: (await listCliModels(agent.provider, { refresh })).models });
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
    sessions.emitWs({ type: 'agent:status', agent });
    if (agent.endpointPreset) freellmapi?.scheduleSync();
    return c.json({ agent }, 201);
  });

  app.patch('/api/agents/:id', async (c) => {
    const body = UpdateAgentSchema.parse(await c.req.json());
    const agent = repo.updateAgent(c.req.param('id'), body);
    if (!agent) return c.json({ error: 'Agent not found' }, 404);
    accountInfo.invalidate(agent.id);
    sessions.emitWs({ type: 'agent:status', agent });
    if (agent.endpointPreset && (body.apiKey !== undefined || body.baseUrl !== undefined || body.endpointPreset !== undefined)) {
      freellmapi?.scheduleSync();
    }
    return c.json({ agent });
  });

  app.delete('/api/agents/:id', (c) => {
    routerRepo?.deleteProvidersForAgent(c.req.param('id'));
    const hadEndpoint = Boolean(repo.getAgent(c.req.param('id'))?.endpointPreset);
    const deleted = repo.deleteAgent(c.req.param('id'));
    if (deleted && hadEndpoint) freellmapi?.scheduleSync();
    return deleted ? c.json({ deleted: true }) : c.json({ error: 'Agent not found' }, 404);
  });

  // --- FreeLLMAPI integrado ---
  app.get('/api/freellmapi', (c) => {
    if (!freellmapi) return c.json({ status: null });
    return c.json({ status: freellmapi.status() });
  });

  app.post('/api/freellmapi/restart', async (c) => {
    if (!freellmapi) return c.json({ error: 'FreeLLMAPI está desactivado en este daemon.' }, 409);
    await freellmapi.start();
    return c.json({ status: freellmapi.status() });
  });

  // --- Sesiones (conversaciones de un proyecto) ---
  app.get('/api/workspaces/:id/sessions', (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    return c.json({ sessions: sessions.listSessions(workspace.id) });
  });

  app.post('/api/workspaces/:id/sessions', async (c) => {
    const workspace = repo.getWorkspace(c.req.param('id'));
    if (!workspace) return c.json({ error: 'Workspace not found' }, 404);
    const body = CreateSessionSchema.parse(await c.req.json().catch(() => ({})));
    if (body.accountId && !repo.getAgent(body.accountId)) {
      return c.json({ error: `Account not found: ${body.accountId}` }, 404);
    }
    const session = repo.createSession({ workspaceId: workspace.id, ...body });
    sessions.emitWs({ type: 'session:updated', session });
    return c.json({ session }, 201);
  });

  /** Ids de las sesiones con un turno en curso, de todos los proyectos. */
  app.get('/api/sessions/busy', (c) => {
    const busy = [...repo.busySessions]
      .map((id) => repo.getSession(id))
      .filter((s) => s !== null)
      .map((s) => ({ sessionId: s.id, workspaceId: s.workspaceId }));
    return c.json({ busy });
  });

  app.patch('/api/sessions/:id', async (c) => {
    const body = UpdateSessionSchema.parse(await c.req.json());
    if (body.accountId && !repo.getAgent(body.accountId)) {
      return c.json({ error: `Account not found: ${body.accountId}` }, 404);
    }
    const session = sessions.updateSession(c.req.param('id'), body);
    if (!session) return c.json({ error: 'Session not found' }, 404);
    return c.json({ session });
  });

  app.delete('/api/sessions/:id', (c) => {
    try {
      const deleted = sessions.deleteSession(c.req.param('id'));
      return deleted ? c.json({ deleted: true }) : c.json({ error: 'Session not found' }, 404);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  app.post('/api/sessions/:id/cancel', (c) => {
    const cancelled = sessions.cancelTurn(c.req.param('id'));
    return c.json({ cancelled });
  });

  app.get('/api/sessions/:id/commands', (c) => {
    const commands = sessions.listCommands(c.req.param('id'));
    if (!commands) return c.json({ error: 'Session not found' }, 404);
    return c.json({ commands });
  });

  app.post('/api/messages/:id/approval', async (c) => {
    const body = ApprovalDecisionSchema.parse(await c.req.json());
    try {
      return c.json(await sessions.answerApproval(c.req.param('id'), body.approve, body.answers));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  app.get('/api/sessions/:id/messages', (c) => {
    const session = repo.getSession(c.req.param('id'));
    if (!session) return c.json({ error: 'Session not found' }, 404);
    return c.json({ messages: repo.listMessages(session.id) });
  });

  app.post('/api/sessions/:id/messages', async (c) => {
    const body = SendMessageSchema.parse(await c.req.json());
    const res = await sessions.send(c.req.param('id'), body);
    return c.json(res);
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

  // Proxy de cuentas de agregador: lo usan los CLIs que lanza Legion, con la clave efímera del daemon.
  app.post('/v1/accounts/:id/chat/completions', async (c) => {
    const { freeRouter: router } = requireRouter();
    const auth = c.req.header('authorization') ?? '';
    if (!proxyToken || auth !== `Bearer ${proxyToken}`) return c.json({ error: { message: 'No autorizado' } }, 401);
    const agent = repo.getAgent(c.req.param('id'));
    if (!agent?.baseUrl) return c.json({ error: { message: 'Esa cuenta ya no existe o no tiene URL.' } }, 400);
    const body = (await c.req.json()) as Record<string, unknown>;
    return router.proxyAccountChat(agent.id, agent.name, body);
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

  // Suma un modelo de una conexión al pool. Crea la cuenta "Modelos gratis" la primera vez.
  app.post('/api/router/pool', async (c) => {
    const { routerRepo: rRepo } = requireRouter();
    const body = AddPoolModelSchema.parse(await c.req.json());
    const agent = repo.getAgent(body.agentId);
    if (!agent) return c.json({ error: 'Agent not found' }, 404);
    if (!agent.baseUrl || agent.endpointPreset === 'legion_free_pool') {
      return c.json({ error: 'Solo se pueden sumar modelos de una conexión con endpoint (invalid)' }, 400);
    }
    const existing = rRepo.listProviders().find((p) => p.agentId === agent.id && p.model === body.model);
    const provider =
      existing ??
      rRepo.createProvider({
        name: agent.name,
        preset: agent.endpointPreset ?? 'custom',
        baseUrl: agent.baseUrl,
        model: body.model,
        agentId: agent.id,
      });
    let poolAccount = repo.listAgents().find((a) => a.endpointPreset === 'legion_free_pool');
    if (!poolAccount) {
      poolAccount = repo.createAgent({
        name: 'Modelos gratis',
        provider: 'opencode',
        model: 'auto',
        endpointPreset: 'legion_free_pool',
        baseUrl: `${new URL(c.req.url).origin}/v1`,
      });
      sessions.emitWs({ type: 'agent:status', agent: poolAccount });
    }
    return c.json({ provider, poolAccount }, existing ? 200 : 201);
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

  app.onError((err, c) => {
    const message = err instanceof Error ? err.message : String(err);
    let status: 400 | 404 | 500 = 500;
    if (
      err.name === 'ZodError' ||
      /already exists|invalid|elegí una cuenta/i.test(message)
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
          sessions.on('ws', onWsEvent);

          const close = () =>
            new Promise<void>((resolveClose) => {
              sessions.off('ws', onWsEvent);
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
