import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import {
  ApprovalDecisionSchema,
  CreateAgentSchema,
  CreateSessionSchema,
  CreateWorkspaceSchema,
  DiscoverModelsSchema,
  SendMessageSchema,
  UpdateAgentSchema,
  UpdateSessionSchema,
  UpdateWorkspaceSchema,
  defaultModelForProvider,
  isChatsWorkspace,
  type WsEvent,
} from '@legion/shared';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { WebSocket, WebSocketServer } from 'ws';
import { detectInstalledClis, listAllCliModels } from '../adapters/discovery.js';
import { listEndpointModels } from '../services/model-catalog.js';
import type { LegionRepository } from '../db/repositories.js';
import type { AccountProxy, AgentEndpointResolver } from '../services/account-proxy.js';
import { isFreeLlmApiAccount, type FreeLlmApiService } from '../services/freellmapi-service.js';
import { AccountInfoService } from '../services/account-info-service.js';
import { SkillsService } from '../services/skills-service.js';
import type { SessionService } from '../services/session-service.js';
import { listAccountModels } from '../services/account-models.js';
import type { ChildSessionService } from '../services/child-sessions.js';
import type { McpTokens } from '../services/mcp-tokens.js';
import { registerMcpRoute } from './mcp-server.js';

export interface LegionHttpApp {
  app: Hono;
  start: (port?: number, host?: string) => Promise<{ port: number; host: string; close: () => Promise<void> }>;
}

export function createLegionHttpApp(
  repo: LegionRepository,
  sessions: SessionService,
  accountProxy?: AccountProxy,
  opts: {
    /** Clave efímera del proxy de cuentas (`/v1/accounts/:id`). */
    proxyToken?: string;
    /** URL y clave actuales de una cuenta (la de FreeLLMAPI cambia con su puerto). */
    resolveEndpoint?: AgentEndpointResolver;
    freellmapi?: FreeLlmApiService;
    /** Sesiones hijas: las usan el MCP de Legion (`/mcp`) y la cancelación de una hija en cola. */
    children?: ChildSessionService;
    /** Tokens por turno del MCP de Legion; sin ellos no se registra `/mcp`. */
    mcpTokens?: McpTokens;
  } = {}
): LegionHttpApp {
  const { proxyToken, freellmapi, children, mcpTokens } = opts;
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
      version: '0.2.0',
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
    if (isChatsWorkspace({ id: c.req.param('id') })) return c.json({ error: 'Chats no se puede borrar' }, 400);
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
    return c.json(await listAccountModels(agent, { resolveEndpoint, freellmapi, refresh }));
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

  // La cuenta de FreeLLMAPI viene con Legion: se le puede cambiar el modelo, pero no borrarla, renombrarla ni
  // apuntarla a otro lado (su URL y su clave las pone el daemon).
  const BUILT_IN_ACCOUNT = 'La cuenta Gratis (FreeLLMAPI) viene con Legion: no se puede borrar ni renombrar.';

  app.patch('/api/agents/:id', async (c) => {
    const body = UpdateAgentSchema.parse(await c.req.json());
    const existing = repo.getAgent(c.req.param('id'));
    if (
      existing &&
      isFreeLlmApiAccount(existing) &&
      ((body.name !== undefined && body.name !== existing.name) ||
        (body.endpointPreset !== undefined && body.endpointPreset !== existing.endpointPreset) ||
        (body.baseUrl !== undefined && body.baseUrl !== existing.baseUrl) ||
        Boolean(body.apiKey) ||
        (body.configDir !== undefined && body.configDir !== existing.configDir))
    ) {
      return c.json({ error: BUILT_IN_ACCOUNT }, 400);
    }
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
    const existing = repo.getAgent(c.req.param('id'));
    if (existing && isFreeLlmApiAccount(existing)) return c.json({ error: BUILT_IN_ACCOUNT }, 400);
    const hadEndpoint = Boolean(existing?.endpointPreset);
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

  // Proveedores que no piden clave (ven los prompts): el usuario decide si los suma. Apagados por defecto.
  app.post('/api/freellmapi/keyless', async (c) => {
    if (!freellmapi) return c.json({ error: 'FreeLLMAPI está desactivado en este daemon.' }, 409);
    const body = (await c.req.json()) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') return c.json({ error: 'enabled is required (invalid)' }, 400);
    await freellmapi.setKeyless(body.enabled);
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
  app.get('/api/sessions', (c) => {
    return c.json({ sessions: sessions.listAllSessions() });
  });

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

  app.post('/api/sessions/:id/move', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { workspaceId?: unknown };
    if (typeof body.workspaceId !== 'string' || !body.workspaceId) return c.json({ error: 'Falta workspaceId' }, 400);
    try {
      const session = sessions.moveSession(c.req.param('id'), body.workspaceId);
      return session ? c.json({ session }) : c.json({ error: 'Session or workspace not found' }, 404);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  app.post('/api/sessions/:id/cancel', (c) => {
    const id = c.req.param('id');
    const cancelled = sessions.cancelTurn(id) || Boolean(children?.cancelQueued(id));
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

  // MCP de Legion: los CLIs de una sesión principal abren sesiones hijas con otra cuenta.
  if (children && mcpTokens) {
    registerMcpRoute(app, {
      tokens: mcpTokens,
      children,
      repo,
      listModels: (agent) => listAccountModels(agent, { resolveEndpoint, freellmapi }),
    });
  }

  // Proxy de las cuentas con endpoint: lo usan los CLIs que lanza Legion, con la clave efímera del daemon.
  app.post('/v1/accounts/:id/chat/completions', async (c) => {
    if (!accountProxy) throw new Error('AccountProxy is not initialized');
    const auth = c.req.header('authorization') ?? '';
    if (!proxyToken || auth !== `Bearer ${proxyToken}`) return c.json({ error: { message: 'No autorizado' } }, 401);
    const agent = repo.getAgent(c.req.param('id'));
    if (!agent?.baseUrl) return c.json({ error: { message: 'Esa cuenta ya no existe o no tiene URL.' } }, 400);
    const body = (await c.req.json()) as Record<string, unknown>;
    return accountProxy.proxyAccountChat(agent.id, agent.name, body);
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
