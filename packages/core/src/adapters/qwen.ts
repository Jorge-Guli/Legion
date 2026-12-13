import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PermissionMode } from '@legion/shared';
import { acpMcpServers, runAcpTurn } from './acp-client.js';
import { resolveQwenCli } from './discovery.js';
import type { AgentAdapter, CommandCatalog, CommandSpec, RunRequest, RunResult } from './types.js';

/**
 * Qwen Code (Apache-2.0) corre las cuentas de API y agregadores (OpenRouter, Groq, Ollama…) y la cuenta Gratis
 * (FreeLLMAPI). Viene dentro del instalador y lo ejecuta el mismo Node del daemon (el de Electron en la app):
 * el usuario no instala nada. El endpoint llega solo por env (OPENAI_BASE_URL/OPENAI_API_KEY/OPENAI_MODEL)
 * y su configuración vive en una carpeta propia de Legion (QWEN_HOME), nunca en ~/.qwen.
 */
export interface QwenAdapterOptions {
  /** Carpeta de Qwen para Legion (QWEN_HOME): sesiones y ajustes. Sin ella usa ~/.qwen. */
  home?: string;
  /** Ruta a cli.js de @qwen-code/qwen-code. Por defecto LEGION_QWEN_PATH o el paquete instalado. */
  cliPath?: string;
  /** Tope de la espera a que el MCP de Legion esté listo antes del prompt. */
  mcpReadyTimeoutMs?: number;
}

/**
 * Ajustes de Qwen que Legion fija: menos tokens por pedido y nada en segundo plano.
 * - skills del usuario (~/.claude, ~/.agents…): su lista sola son ~25k tokens por pedido; quedan las del proyecto.
 * - memoria automática y "dream": cada turno sumaba un pedido extra al modelo (gasta la cuota gratis).
 * - sugerencias, auto-update y estadísticas de uso: no aplican dentro de Legion.
 */
export const QWEN_SETTINGS = {
  general: { enableAutoUpdate: false },
  privacy: { usageStatisticsEnabled: false },
  ui: { enableFollowupSuggestions: false },
  memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
  skills: { disabledLevels: ['user'] },
};

/** Modo de Legion → modo de Qwen. "auto" de Qwen usa un clasificador con el modelo (pedidos extra): no se usa. */
/** Tope por defecto de la espera al MCP: si no queda listo, el turno sigue sin esperar más. */
export const QWEN_MCP_READY_TIMEOUT_MS = 5000;
const QWEN_MCP_POLL_MS = 100;

/**
 * Qwen conecta los MCP de la sesión en segundo plano después de `session/new`: un prompt inmediato no ve sus
 * herramientas (sondeo 2026-12-13: 2 de 3 turnos sin espera fallaron, 5 de 5 con espera anduvieron). Su estado
 * por sesión está en `qwen/status/session/resources` (`mcp.discoveryState`: not_started | in_progress | completed).
 * Se consulta hasta completed o hasta el tope; si Qwen no entiende el método, no se espera.
 */
export async function waitForQwenMcp(
  request: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>,
  sessionId: string,
  timeoutMs = QWEN_MCP_READY_TIMEOUT_MS
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<'expired'>((resolve) => (timer = setTimeout(() => resolve('expired'), deadline - Date.now())));
    const status = await Promise.race([request('qwen/status/session/resources', { sessionId }), expired]).finally(() => clearTimeout(timer));
    if (status === 'expired') return;
    const mcp = (status.mcp ?? {}) as Record<string, unknown>;
    if (mcp.discoveryState === 'completed') return;
    await new Promise((resolve) => setTimeout(resolve, Math.min(QWEN_MCP_POLL_MS, Math.max(0, deadline - Date.now()))));
  }
}

export function qwenMode(mode: PermissionMode | undefined): string {
  if (mode === 'plan') return 'plan';
  if (mode === 'bypass') return 'yolo';
  return 'auto-edit';
}

export class QwenAdapter implements AgentAdapter {
  readonly provider = 'qwen' as const;
  readonly commandCatalog: CommandCatalog = {
    dirs: [
      { base: 'workspace', path: '.qwen/commands', kind: 'commands' },
      { base: 'workspace', path: '.qwen/skills', kind: 'skills' },
    ],
  };

  constructor(private readonly opts: QwenAdapterOptions = {}) {}

  buildCommand(req: RunRequest): CommandSpec {
    const cli = this.opts.cliPath ?? resolveQwenCli();
    if (!cli) throw new Error('Esta instalación de Legion no trae Qwen Code (falta @qwen-code/qwen-code).');
    if (!req.agent.baseUrl) throw new Error(`La cuenta ${req.agent.name} no tiene endpoint.`);

    const args = [cli, '--acp', '--auth-type', 'openai'];
    for (const dir of req.extraDirs ?? []) args.push('--include-directories', resolve(dir));

    const env: Record<string, string | undefined> = {
      QWEN_CODE_NO_RELAUNCH: '1',
      OPENAI_BASE_URL: req.agent.baseUrl,
      OPENAI_API_KEY: req.apiKey || 'legion-local',
      OPENAI_MODEL: req.agent.model || 'auto',
    };
    if (this.opts.home) env.QWEN_HOME = this.opts.home;
    if (process.versions.electron) {
      // Dentro de la app el Node es el de Electron. Qwen borra la variable antes de lanzar comandos del usuario.
      env.ELECTRON_RUN_AS_NODE = '1';
      env.QWEN_CODE_SCRUB_ELECTRON_RUN_AS_NODE = '1';
    }
    return { command: process.execPath, args, env };
  }

  parseOutput(): RunResult {
    throw new Error('Qwen Code corre solo por ACP.');
  }

  run(req: RunRequest): Promise<RunResult> {
    let spec: CommandSpec;
    try {
      spec = this.buildCommand(req);
      this.ensureSettings();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return Promise.resolve({ text: '', externalSessionId: req.externalSessionId ?? null, exitCode: 1, rateLimited: false, errorMessage: message, rawOutput: message });
    }
    return runAcpTurn({
      command: spec.command,
      args: spec.args,
      // Qwen guarda cada sesión con la ruta tal cual y solo la retoma con la misma: siempre en formato nativo (C:\\…).
      cwd: resolve(req.cwd),
      env: spec.env,
      signal: req.signal,
      prompt: req.prompt,
      sessionId: req.externalSessionId,
      modeId: qwenMode(req.permissionMode),
      extraDirs: req.extraDirs?.map((dir) => resolve(dir)),
      mcpServers: acpMcpServers(req.mcp),
      waitForMcp: (request, sessionId) => waitForQwenMcp(request, sessionId, this.opts.mcpReadyTimeoutMs),
      autoApprove: req.permissionMode === 'bypass',
      onPermissionRequest: req.onPermissionRequest,
    });
  }

  /** Escribe los ajustes de Legion en QWEN_HOME/settings.json (solo si cambiaron). */
  private ensureSettings(): void {
    const home = this.opts.home;
    if (!home) return;
    const file = join(home, 'settings.json');
    const content = `${JSON.stringify(QWEN_SETTINGS, null, 2)}\n`;
    try {
      if (readFileSync(file, 'utf8') === content) return;
    } catch {
      // No existe todavía.
    }
    mkdirSync(home, { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
}
