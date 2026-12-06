import type { AgentProfile, AgentProvider } from '@legion/shared';

export interface RunRequest {
  agent: AgentProfile;
  prompt: string;
  cwd: string;
  externalSessionId?: string | null;
  mcpConfigPath?: string | null;
  mcpUrl?: string | null;
  apiKey?: string | null;
  permissionMode?: 'plan' | 'acceptEdits';
  /** Tools nativas vetadas (solo Claude: `--disallowedTools`). */
  disallowedTools?: string[];
  signal?: AbortSignal;
}

export interface RunResult {
  text: string;
  externalSessionId: string | null;
  exitCode: number;
  rateLimited: boolean;
  errorMessage: string | null;
  rawOutput: string;
}

export interface CommandSpec {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
}

export interface AgentAdapter {
  readonly provider: AgentProvider;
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

/** Tools nativas que el orquestador NO debe usar: delega, no edita ni ejecuta comandos. */
export const ORCHESTRATOR_DISALLOWED_TOOLS = ['Edit', 'Write', 'NotebookEdit', 'Bash'];

/**
 * Claude Code en `--permission-mode plan` bloquea las tools MCP (p. ej. `delegate_task`), así que un
 * orquestador en plan no puede delegar. Para Claude, el orquestador corre en `acceptEdits` pero con
 * las tools de edición/shell vetadas: puede delegar y leer, no modificar el repo. Otros proveedores
 * conservan el modo configurado.
 */
export function resolveRunPolicy(
  provider: AgentProvider,
  isOrchestrator: boolean,
  configured: 'plan' | 'acceptEdits'
): Pick<RunRequest, 'permissionMode' | 'disallowedTools'> {
  if (provider === 'claude' && isOrchestrator && configured === 'plan') {
    return { permissionMode: 'acceptEdits', disallowedTools: ORCHESTRATOR_DISALLOWED_TOOLS };
  }
  return { permissionMode: configured };
}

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
