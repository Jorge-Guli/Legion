export type WorkspaceMode = 'git' | 'folder';

export type AgentProvider = 'antigravity' | 'claude' | 'opencode' | 'codex' | 'qwen' | 'mock';

export type AgentStatus = 'ready' | 'working' | 'rate_limited' | 'error';

export type EndpointPreset =
  | 'freellmapi'
  | 'ollama'
  | 'ollama_cloud'
  | 'openrouter'
  | 'huggingface'
  | 'kilocode'
  | 'opencode_zen'
  | 'deepseek'
  | 'groq'
  | 'cerebras'
  | 'google_ai_studio'
  | 'github_models'
  | 'nvidia_nim'
  | 'mistral'
  | 'custom';

/** Cuenta de Legion cuya clave (o endpoint propio) alimenta al FreeLLMAPI integrado. */
export interface FreeLlmApiKeySource {
  accountId: string;
  accountName: string;
  /** Plataforma de FreeLLMAPI (openrouter, groq, google…) o `custom` para un endpoint /v1 propio. */
  platform: string;
}

/** Estado del FreeLLMAPI que Legion trae adentro y corre como proceso hijo del daemon. */
export interface FreeLlmApiStatus {
  /** `missing`: esta instalación no trae el bundle. */
  state: 'off' | 'starting' | 'running' | 'error' | 'missing';
  port: number | null;
  error: string | null;
  version: string | null;
  commit: string | null;
  keys: FreeLlmApiKeySource[];
  /**
   * Proveedores que no piden clave (AI Horde, OVH, Kilo…): ven los prompts, así que el usuario decide si
   * los suma. `active`: los que FreeLLMAPI tiene prendidos ahora.
   */
  keyless: { enabled: boolean; active: string[] };
}

/**
 * Permisos con los que corre el CLI en una sesión.
 * - `plan`: solo lectura (analiza y propone).
 * - `auto`: puede editar y ejecutar comandos; el propio CLI frena lo riesgoso (modo auto de cada CLI).
 * - `bypass`: aprueba todo sin preguntar (para CLI o cuentas sin modo auto).
 */
export type PermissionMode = 'plan' | 'auto' | 'bypass';

export interface Workspace {
  id: string;
  name: string;
  path: string;
  mode: WorkspaceMode;
  defaultBranch: string;
  /** Carpetas fuera del proyecto que los CLI pueden leer y editar (se pasan con --add-dir o equivalente). */
  extraDirs: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  provider: AgentProvider;
  model: string;
  configDir: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  endpointPreset: EndpointPreset | null;
  status: AgentStatus;
  lastError: string | null;
  /** Marcada con ★: va arriba en el selector de cuenta del chat. */
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Una conversación dentro de un proyecto. Tiene su propio historial y la cuenta/modelo elegidos en este
 * momento; se pueden cambiar cuando se quiera. Cada CLI mantiene su propia sesión (ver `cli_sessions`) y,
 * al cambiar de cuenta, la nueva recibe el historial que no vio.
 */
export interface ChatSession {
  id: string;
  workspaceId: string;
  title: string;
  /** Cuenta elegida (null = todavía sin elegir). */
  accountId: string | null;
  /** Modelo elegido (null = el modelo por defecto de la cuenta). */
  model: string | null;
  permissionMode: PermissionMode;
  /** Sesión principal que abrió a esta como hija (null = sesión normal o hija suelta). */
  parentSessionId: string | null;
  /** Tarea que recibió la hija. */
  childTask: string | null;
  /** Estado de la hija (null = no es hija). */
  childStatus: ChildStatus | null;
  /** Hay un turno en curso. */
  busy: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ChildStatus =
  | 'en_cola'
  | 'corriendo'
  | 'esperando'
  | 'terminada'
  | 'error'
  | 'limite'
  | 'detenida'
  | 'interrumpida';

/** Estados en los que la hija todavía no terminó. */
export const ACTIVE_CHILD_STATUSES: readonly ChildStatus[] = ['en_cola', 'corriendo', 'esperando'];

/** Origen de un mensaje que no escribió el usuario: aviso de una hija o la tarea que recibió. */
export type MessageOrigin = 'child_report' | 'parent_task';

export type MessageRole = 'user' | 'assistant' | 'system';

export interface Message {
  id: string;
  sessionId: string;
  workspaceId: string;
  role: MessageRole;
  /** Cuenta que respondió (o a la que se le escribió). */
  accountId: string | null;
  model: string | null;
  content: string;
  /** Pedido de permiso del CLI que el usuario aprueba o rechaza desde Legion. */
  approval: ApprovalRequest | null;
  origin: MessageOrigin | null;
  createdAt: string;
}

export interface ApprovalRequest {
  /** Herramientas que el CLI pidió (Edit, Bash…): se habilitan al aprobar. */
  actions: string[];
  /** Detalle legible: herramienta y sobre qué (archivo, comando), si el CLI lo informa. */
  details: string[];
  /** `expired`: era un pedido en vivo y el turno terminó (o Legion se reinició) antes de responderlo. */
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  /**
   * En vivo: el CLI está pausado esperando esta respuesta y sigue en el mismo turno al responder.
   * Si falta, es un pedido post-turno: aprobar relanza el turno con esas herramientas habilitadas.
   */
  live?: boolean;
  /** `tool` (permiso de herramienta), `plan` (aprobar un plan y salir de modo plan), `question` (el CLI pregunta). */
  kind?: 'tool' | 'plan' | 'question';
  /** Texto del plan, si kind = 'plan'. */
  plan?: string;
  /** Preguntas del CLI con sus opciones, si kind = 'question'. */
  questions?: CliQuestion[];
  /** Respuestas elegidas (pregunta → opción), una vez respondidas. */
  answers?: Record<string, string>;
}

export interface CliQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: Array<{ label: string; description?: string }>;
}

export interface CliInfo {
  provider: Exclude<AgentProvider, 'mock'>;
  installed: boolean;
  executablePath: string | null;
  version: string | null;
}

export interface CliModelOption {
  id: string;
  label: string;
  /** Gratis: precio 0, modelo ":free", tier gratuito del proveedor o modelo local. */
  free?: boolean;
  /** Admite herramientas (editar, correr comandos). null = el proveedor no lo informa. */
  tools?: boolean | null;
}

export type WsEvent =
  | { type: 'agent:status'; agent: AgentProfile }
  | { type: 'agent:rate_limited'; agent: AgentProfile; reason: string }
  | { type: 'message:created'; message: Message }
  | { type: 'message:updated'; message: Message }
  | { type: 'session:updated'; session: ChatSession }
  | { type: 'session:deleted'; sessionId: string; workspaceId: string };

// --- Account info (login identity + usage) ---

export interface AccountIdentity {
  loggedIn: boolean;
  email: string | null;
  orgName: string | null;
  plan: string | null;
  authMethod: string | null;
  error: string | null;
}

export type UsageWindow = '5h' | 'weekly' | 'other';

export interface UsageBucket {
  id: string;
  group: string | null;
  label: string;
  window: UsageWindow;
  /** Fracción restante 0..1 (solo cuando el proveedor la expone oficialmente). */
  remainingFraction: number | null;
  /** Tokens consumidos (estimación local, cuando no hay dato oficial de restante). */
  usedTokens: number | null;
  resetTime: string | null;
}

export interface AccountUsage {
  source: 'agy-quota' | 'claude-local' | 'none';
  /** true = número estimado localmente, no dato oficial del proveedor. */
  estimated: boolean;
  buckets: UsageBucket[];
  note: string | null;
}

export interface AccountInfo {
  agentId: string;
  identity: AccountIdentity | null;
  usage: AccountUsage | null;
  fetchedAt: string;
}

/** Comando con barra que ofrece el CLI de una cuenta (built-in, skill, comando o workflow propio). */
export interface CliCommand {
  name: string;
  description: string;
  source: 'builtin' | 'skill' | 'command';
}
