import type { AgentProfile, AgentProvider, CliQuestion, PermissionMode } from '@legion/shared';

export interface RunRequest {
  agent: AgentProfile;
  prompt: string;
  cwd: string;
  externalSessionId?: string | null;
  apiKey?: string | null;
  permissionMode?: PermissionMode;
  /** Carpetas fuera de cwd que el CLI puede usar (las del proyecto). */
  extraDirs?: string[];
  /** Herramientas que el usuario aprobó desde Legion para este turno. */
  grant?: string[];
  signal?: AbortSignal;
  /** Servidor MCP de Legion (HTTP) que el CLI puede usar en este turno. Cada adapter lo traduce a su formato. */
  mcp?: { name: 'legion'; url: string; token: string };
  /**
   * Si el CLI puede pausar el turno para preguntar (permiso, plan, pregunta), el adapter llama acá y espera
   * la respuesta del usuario. Un adapter que no lo soporta lo ignora y reporta las negaciones al final.
   */
  onPermissionRequest?: (request: LivePermissionRequest) => Promise<LivePermissionDecision>;
}

/** Lo que el CLI pregunta en medio del turno. Genérico: cada adapter traduce su protocolo a esto. */
export interface LivePermissionRequest {
  kind: 'tool' | 'plan' | 'question';
  /** Herramienta del CLI (Bash, Write, ExitPlanMode, AskUserQuestion…). */
  toolName: string;
  /** Detalle legible: herramienta y sobre qué (archivo, comando). */
  details: string[];
  plan?: string;
  questions?: CliQuestion[];
}

export interface LivePermissionDecision {
  approve: boolean;
  /** Respuestas a las preguntas (texto de la pregunta → opción elegida). */
  answers?: Record<string, string>;
  /** Motivo que recibe el CLI al rechazar. */
  message?: string;
}

/** Herramientas del servidor MCP `legion`. Las usa el servidor (`server/mcp-server.ts`) y la autoaprobación. */
export const LEGION_MCP_TOOLS = ['legion_listar_cuentas', 'legion_abrir_sesion_hija', 'legion_estado_hijas'] as const;
export type LegionMcpTool = (typeof LEGION_MCP_TOOLS)[number];

/**
 * Herramienta del servidor MCP de Legion, con nombre exacto: `legion_listar_cuentas` (nombre propio) o
 * `mcp__legion__legion_listar_cuentas` (nombre con el servidor). Un prefijo no alcanza: Qwen llama
 * `mcp__legion__x__y` a la herramienta `y` de un servidor `legion__x`. Cada adapter la aplica solo al campo de su
 * CLI que identifica el servidor sin dudas.
 */
export function isLegionTool(name: string): boolean {
  return LEGION_MCP_TOOLS.some((tool) => name === tool || name === `mcp__legion__${tool}`);
}

export interface RunResult {
  text: string;
  externalSessionId: string | null;
  exitCode: number;
  rateLimited: boolean;
  errorMessage: string | null;
  rawOutput: string;
  /** Acciones que el CLI bloqueó por permisos (si las reporta). */
  deniedActions?: string[];
  /** Detalle legible de cada bloqueo (herramienta + archivo/comando). */
  deniedDetails?: string[];
}

export interface CommandSpec {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
}

/**
 * Dónde guarda un CLI sus comandos con barra. Es solo datos: Legion los lee de disco con un escáner
 * genérico, así que sumar un CLI nuevo es declarar sus carpetas, no escribir código.
 * `base`: 'home' (perfil del usuario) o 'workspace' (carpeta del proyecto).
 * `kind`: 'skills' (carpetas con SKILL.md, se busca en profundidad, incluye plugins)
 *         o 'commands' (archivos .md; las subcarpetas dan nombres `carpeta:comando`).
 */
export interface CommandCatalog {
  builtins?: Array<{ name: string; description: string }>;
  dirs: Array<{ base: 'home' | 'workspace'; path: string; kind: 'skills' | 'commands' }>;
}

export interface AgentAdapter {
  readonly provider: AgentProvider;
  /** Comandos con barra que el CLI acepta en modo no interactivo. */
  readonly commandCatalog?: CommandCatalog;
  buildCommand(req: RunRequest): CommandSpec;
  parseOutput(stdout: string, stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult;
  run(req: RunRequest): Promise<RunResult>;
}

const RATE_LIMIT_PATTERNS = [
  /\b429\b/i,
  /rate[_\s-]?limit/i,
  /quota\s*(exceeded|exhausted|limit)/i,
  /usage\s*limit/i,
  /limit\s*reached/i,
  /too\s+many\s+requests/i,
  /resource[_\s-]?exhausted/i,
  /overloaded_error/i,
  /try\s+again\s+in\s+\d+/i,
];

export function isRateLimitText(text: string): boolean {
  if (!text) return false;
  return RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Detecta rate limit SOLO en ejecuciones fallidas y SOLO sobre el texto de error
 * (stderr + mensaje de error). Nunca sobre la respuesta normal del modelo ni sobre
 * metadatos JSON (p. ej. "duration_ms": 429), que causaban falsos positivos.
 */
export function detectRateLimit(failed: boolean, ...errorTexts: string[]): boolean {
  if (!failed) return false;
  return isRateLimitText(errorTexts.filter(Boolean).join('\n'));
}

export function extractJsonRecords(raw: string): Record<string, unknown>[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Try whole stdout as single JSON object or array
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
    }
    if (parsed && typeof parsed === 'object') {
      return [parsed as Record<string, unknown>];
    }
  } catch {
    // Fall through to NDJSON parsing
  }

  const records: Record<string, unknown>[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const lineTrimmed = line.trim();
    if (!lineTrimmed.startsWith('{')) continue;
    try {
      const obj = JSON.parse(lineTrimmed) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        records.push(obj as Record<string, unknown>);
      }
    } catch {
      // Skip non-JSON diagnostic lines
    }
  }
  return records;
}
