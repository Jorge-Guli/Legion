import type { AgentProfile, CliModelOption, PermissionMode } from '@legion/shared';
import type { Hono } from 'hono';
import type { LegionRepository } from '../db/repositories.js';
import { resolveAccount, SAME_ACCOUNT_ERROR, type ChildSessionService } from '../services/child-sessions.js';
import type { McpTokenContext, McpTokens } from '../services/mcp-tokens.js';
import type { CatalogResult } from '../services/model-catalog.js';
import { LEGION_MCP_TOOLS, type LegionMcpTool } from '../adapters/types.js';

export interface McpRouteDeps {
  tokens: McpTokens;
  children: ChildSessionService;
  repo: LegionRepository;
  listModels: (agent: AgentProfile) => Promise<CatalogResult>;
  /** Tope de espera del catálogo de cada cuenta (por defecto `CATALOG_TIMEOUT_MS`). */
  catalogTimeoutMs?: number;
}

/** Una cuenta lenta (o caída) no traba la lista: pasado este tope sale sin modelos. */
export const CATALOG_TIMEOUT_MS = 3000;
/**
 * Ids de modelo por cuenta en la lista general. Hay catálogos de cientos de modelos (Kilo, OpenRouter) y la respuesta
 * entera pasaba el tope de salida de las herramientas MCP de los CLIs; la lista completa se pide con `cuenta`.
 */
export const LIST_MODELS_MAX = 20;
const ERROR_MAX_CHARS = 200;

/** Versión que se responde si el cliente no pide una. */
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const PERMISSION_MODES: PermissionMode[] = ['plan', 'auto', 'bypass'];
// Los mismos nombres que la autoaprobación de los adapters reconoce como de Legion.
const [LISTAR, ABRIR, ESTADO] = LEGION_MCP_TOOLS;

const TOOLS = [
  {
    name: LISTAR,
    description:
      'Lista las otras cuentas conectadas a Legion (no la tuya), con su estado, su modelo por defecto, cuántos ' +
      `modelos tiene y hasta ${LIST_MODELS_MAX} ids de modelo, para delegarle una tarea a OTRA cuenta con ` +
      'legion_abrir_sesion_hija. Con "cuenta" devuelve solo esa cuenta con todos sus modelos; con "buscar" filtra ' +
      'los modelos por id. Para otro modelo de tu misma cuenta usá tus propios subagentes.',
    inputSchema: {
      type: 'object',
      properties: {
        cuenta: { type: 'string', description: 'Id o nombre de una cuenta: devuelve solo esa, con la lista completa de modelos.' },
        buscar: { type: 'string', description: 'Texto que tiene que estar en el id del modelo (sin distinguir mayúsculas).' },
      },
    },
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
        modelo: {
          type: 'string',
          description:
            'Id de un modelo de esa cuenta, tal como lo da legion_listar_cuentas. Sin él, el modelo por defecto de la cuenta.',
        },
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

// JSON compacto: los CLIs cortan las salidas grandes de las herramientas MCP.
const text = (data: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
const toolError = (message: string) => ({ content: [{ type: 'text', text: message }], isError: true });

function clipError(message: string): string {
  return message.length > ERROR_MAX_CHARS ? `${message.slice(0, ERROR_MAX_CHARS)}…` : message;
}

/** Los primeros `LIST_MODELS_MAX` ids en el orden del catálogo, sin dejar afuera el modelo por defecto. */
function firstIds(ids: string[], defaultModel: string | null): string[] {
  if (ids.length <= LIST_MODELS_MAX) return ids;
  const first = ids.slice(0, LIST_MODELS_MAX);
  if (!defaultModel || first.includes(defaultModel) || !ids.includes(defaultModel)) return first;
  return [...ids.slice(0, LIST_MODELS_MAX - 1), defaultModel];
}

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
  const catalogTimeoutMs = deps.catalogTimeoutMs ?? CATALOG_TIMEOUT_MS;

  /** Catálogo de una cuenta con tope de tiempo; si falla o tarda, solo esa cuenta queda sin modelos. */
  const catalogOf = async (agent: AgentProfile): Promise<{ models: CliModelOption[] } | { error: string }> => {
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('El catálogo de modelos no respondió a tiempo.')), catalogTimeoutMs);
    });
    try {
      const result = await Promise.race([listModels(agent), expired]);
      if (result.error && result.models.length === 0) return { error: clipError(result.error) };
      return { models: result.models };
    } catch (err) {
      return { error: clipError(err instanceof Error ? err.message : String(err)) };
    } finally {
      clearTimeout(timer);
    }
  };

  const tools: Record<LegionMcpTool, (ctx: McpTokenContext, args: Record<string, unknown>) => Promise<unknown>> = {
    [LISTAR]: async (ctx, args) => {
      const query = optionalString(args, 'cuenta');
      const search = optionalString(args, 'buscar')?.toLowerCase();
      const matches = (m: CliModelOption) => !search || m.id.toLowerCase().includes(search);
      // Ni la cuenta del turno ni la actual de la sesión principal (pueden diferir si el usuario la cambió).
      const excluded = new Set([ctx.accountId, repo.getSession(ctx.sessionId)?.accountId]);
      const describe = (a: AgentProfile, catalog: { models: CliModelOption[] } | { error: string }) => ({
        id: a.id,
        nombre: a.name,
        proveedor: a.provider,
        estado: a.status,
        modeloPorDefecto: a.model ?? null,
        cantidadModelos: 'models' in catalog ? catalog.models.length : null,
      });

      if (query) {
        const account = resolveAccount(repo.listAgents(), query);
        if (excluded.has(account.id)) throw new ToolError(SAME_ACCOUNT_ERROR);
        const catalog = await catalogOf(account);
        const models = 'models' in catalog ? catalog.models.filter(matches) : [];
        return {
          ...describe(account, catalog),
          modelos: models.map((m) => ({ id: m.id, gratis: Boolean(m.free) })),
          ...('error' in catalog ? { error: catalog.error } : {}),
        };
      }

      const accounts = repo.listAgents().filter((a) => !excluded.has(a.id));
      return Promise.all(
        accounts.map(async (a) => {
          const catalog = await catalogOf(a);
          const ids = 'models' in catalog ? catalog.models.filter(matches).map((m) => m.id) : [];
          return {
            ...describe(a, catalog),
            modelos: firstIds(ids, a.model),
            ...('error' in catalog ? { error: catalog.error } : {}),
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
