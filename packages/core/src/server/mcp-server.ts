import type { AgentProfile, PermissionMode } from '@legion/shared';
import type { Hono } from 'hono';
import type { LegionRepository } from '../db/repositories.js';
import type { ChildSessionService } from '../services/child-sessions.js';
import type { McpTokenContext, McpTokens } from '../services/mcp-tokens.js';
import type { CatalogResult } from '../services/model-catalog.js';
import { LEGION_MCP_TOOLS, type LegionMcpTool } from '../adapters/types.js';

export interface McpRouteDeps {
  tokens: McpTokens;
  children: ChildSessionService;
  repo: LegionRepository;
  listModels: (agent: AgentProfile) => Promise<CatalogResult>;
}

/** Versión que se responde si el cliente no pide una. */
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const PERMISSION_MODES: PermissionMode[] = ['plan', 'auto', 'bypass'];
// Los mismos nombres que la autoaprobación de los adapters reconoce como de Legion.
const [LISTAR, ABRIR, ESTADO] = LEGION_MCP_TOOLS;

const TOOLS = [
  {
    name: LISTAR,
    description:
      'Lista las otras cuentas conectadas a Legion (no la tuya), con sus modelos y su estado, para delegarle una ' +
      'tarea a OTRA cuenta con legion_abrir_sesion_hija. Para otro modelo de tu misma cuenta usá tus propios subagentes.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: ABRIR,
    description:
      'Abre una sesión hija con otra cuenta de Legion, en el mismo proyecto, y le delega una tarea. La hija corre en ' +
      'segundo plano: no esperes su resultado, Legion te avisa con un mensaje cuando termina. No uses tu misma cuenta.',
    inputSchema: {
      type: 'object',
      properties: {
        cuenta: { type: 'string', description: 'Id o nombre de la cuenta (ver legion_listar_cuentas).' },
        tarea: { type: 'string', description: 'Qué tiene que hacer la hija, con todo el contexto que necesita.' },
        modelo: { type: 'string', description: 'Modelo de esa cuenta. Sin él, el modelo por defecto de la cuenta.' },
        titulo: { type: 'string', description: 'Título corto de la sesión hija.' },
        permisos: {
          type: 'string',
          enum: PERMISSION_MODES,
          description: 'plan = solo lectura. Por defecto el de esta sesión, y nunca más permisivo que ese.',
        },
      },
      required: ['cuenta', 'tarea'],
    },
  },
  {
    name: ESTADO,
    description: 'Estado de las sesiones hijas de esta sesión y, de las que terminaron, su resultado.',
    inputSchema: { type: 'object', properties: {} },
  },
] as const;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

class ToolError extends Error {}

const text = (data: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const toolError = (message: string) => ({ content: [{ type: 'text', text: message }], isError: true });

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new ToolError(`"${key}" tiene que ser texto.`);
  return value;
}

/**
 * Servidor MCP `legion` (JSON-RPC 2.0 sobre POST, sin estado). Solo lo usan los CLIs que lanza Legion, con el token
 * del turno en curso: el token dice qué sesión llama, así que nunca se acepta un id de sesión en los argumentos.
 */
export function registerMcpRoute(app: Hono, deps: McpRouteDeps): void {
  const { tokens, children, repo, listModels } = deps;

  const tools: Record<LegionMcpTool, (ctx: McpTokenContext, args: Record<string, unknown>) => Promise<unknown>> = {
    [LISTAR]: async (ctx) => {
      const accounts = repo.listAgents().filter((a) => a.id !== ctx.accountId);
      return Promise.all(
        accounts.map(async (a) => {
          // Una cuenta cuyos modelos no se pueden listar no hace fallar la lista.
          const models = await listModels(a).catch(() => ({ models: [] }) as CatalogResult);
          return {
            id: a.id,
            nombre: a.name,
            proveedor: a.provider,
            modelos: models.models.map((m) => ({ id: m.id, etiqueta: m.label, gratis: Boolean(m.free) })),
            estado: a.status,
          };
        })
      );
    },
    [ABRIR]: async (ctx, args) => {
      const account = optionalString(args, 'cuenta');
      const task = optionalString(args, 'tarea');
      if (!account) throw new ToolError('Falta "cuenta".');
      if (!task) throw new ToolError('Falta "tarea".');
      const permisos = optionalString(args, 'permisos');
      if (permisos && !PERMISSION_MODES.includes(permisos as PermissionMode)) {
        throw new ToolError(`"permisos" tiene que ser ${PERMISSION_MODES.join(', ')}.`);
      }
      return children.open({
        parentSessionId: ctx.sessionId,
        callerAccountId: ctx.accountId,
        account,
        task,
        model: optionalString(args, 'modelo') ?? null,
        title: optionalString(args, 'titulo'),
        permissionMode: permisos as PermissionMode | undefined,
      });
    },
    [ESTADO]: async (ctx) => children.list(ctx.sessionId),
  };

  const handle = async (ctx: McpTokenContext, req: JsonRpcRequest): Promise<unknown> => {
    switch (req.method) {
      case 'initialize': {
        const requested = req.params?.protocolVersion;
        return {
          protocolVersion: typeof requested === 'string' ? requested : DEFAULT_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'legion', version: '0.2.0' },
        };
      }
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: TOOLS };
      case 'tools/call': {
        const name = req.params?.name;
        const known = typeof name === 'string' && (LEGION_MCP_TOOLS as readonly string[]).includes(name);
        const tool = known ? tools[name as LegionMcpTool] : undefined;
        if (!tool) throw Object.assign(new Error(`Unknown tool: ${String(name)}`), { rpcCode: -32602 });
        const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
        try {
          return text(await tool(ctx, typeof args === 'object' && args !== null ? args : {}));
        } catch (err) {
          return toolError(err instanceof Error ? err.message : String(err));
        }
      }
      default:
        throw Object.assign(new Error(`Method not found: ${String(req.method)}`), { rpcCode: -32601 });
    }
  };

  app.get('/mcp', (c) => c.json({ error: 'Method not allowed' }, 405, { allow: 'POST' }));
  app.delete('/mcp', (c) => c.json({ error: 'Method not allowed' }, 405, { allow: 'POST' }));

  app.post('/mcp', async (c) => {
    const auth = c.req.header('authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';
    const ctx = token ? tokens.resolve(token) : null;
    if (!ctx) return c.json({ error: 'No autorizado' }, 401);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }
    const batch = Array.isArray(body);
    const requests = (batch ? body : [body]) as JsonRpcRequest[];
    const responses: unknown[] = [];
    for (const req of requests) {
      // Notificaciones (sin id): no llevan respuesta.
      const isNotification = !req || typeof req !== 'object' || req.id === undefined;
      if (isNotification) continue;
      try {
        if (typeof req.method !== 'string') {
          throw Object.assign(new Error('Invalid request'), { rpcCode: -32600 });
        }
        responses.push({ jsonrpc: '2.0', id: req.id, result: await handle(ctx, req) });
      } catch (err) {
        const code = (err as { rpcCode?: number }).rpcCode ?? -32603;
        const message = err instanceof Error ? err.message : String(err);
        responses.push({ jsonrpc: '2.0', id: req.id, error: { code, message } });
      }
    }
    if (responses.length === 0) return c.body(null, 202);
    return c.json(batch ? responses : responses[0]);
  });
}
