import { executeCliAdapter, extractDeniedActions, extractDeniedDetails, extractSessionIdFromRecords, resolveResponseText } from './cli-base.js';
import { resolveExecutable, spawnInteractive } from './discovery.js';
import {
  detectRateLimit,
  type CommandCatalog,
  extractJsonRecords,
  isRateLimitText,
  type AgentAdapter,
  type CommandSpec,
  type LivePermissionDecision,
  type LivePermissionRequest,
  type RunRequest,
  type RunResult,
} from './types.js';
import type { CliQuestion } from '@legion/shared';

const EFFORT_LEVEL_REGEX = /^(.*):(low|medium|high|xhigh|max)$/i;

export function parseClaudeModelAndEffort(modelSpec: string): { model: string; effort: string | null } {
  const trimmed = modelSpec.trim();
  const match = EFFORT_LEVEL_REGEX.exec(trimmed);
  if (match && match[1].trim().length > 0) {
    return { model: match[1].trim(), effort: match[2].toLowerCase() };
  }
  return { model: trimmed, effort: null };
}

export class ClaudeAdapter implements AgentAdapter {
  readonly provider = 'claude' as const;
  // En -p funcionan las skills y comandos propios empezando el prompt con /nombre
  // (https://code.claude.com/docs/en/headless). Los built-ins de la terminal no.
  readonly commandCatalog: CommandCatalog = {
    dirs: [
      { base: 'workspace', path: '.claude/skills', kind: 'skills' },
      { base: 'workspace', path: '.claude/commands', kind: 'commands' },
      { base: 'home', path: '.claude/skills', kind: 'skills' },
      { base: 'home', path: '.claude/commands', kind: 'commands' },
      { base: 'home', path: '.claude/plugins', kind: 'skills' },
    ],
  };

  constructor(private readonly executableOverride?: string) {}

  buildCommand(req: RunRequest): CommandSpec {
    const command = this.executableOverride || resolveExecutable('claude') || 'claude';
    // En vivo el prompt va por stdin (stream-json) y Claude pausa el turno para pedir permiso por stdio,
    // igual que con el Agent SDK oficial. Sin callback, modo clásico: un JSON al final.
    const args: string[] = req.onPermissionRequest
      ? ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio']
      : ['-p', req.prompt, '--output-format', 'json'];

    if (req.agent.model) {
      const { model, effort } = parseClaudeModelAndEffort(req.agent.model);
      if (model) {
        args.push('--model', model);
      }
      if (effort) {
        args.push('--effort', effort);
      }
    }
    if (req.externalSessionId) {
      args.push('--resume', req.externalSessionId);
    }
    if (req.permissionMode) {
      args.push('--permission-mode', req.permissionMode === 'bypass' ? 'bypassPermissions' : req.permissionMode);
    }
    // Aprobado por el usuario desde Legion: solo esas herramientas, solo este turno.
    const allowed = [...(req.grant ?? [])];
    if (req.mcp) {
      // MCP de Legion solo para este turno, sumado a los del usuario (sin --strict-mcp-config).
      const server = { type: 'http', url: req.mcp.url, headers: { Authorization: `Bearer ${req.mcp.token}` } };
      args.push('--mcp-config', JSON.stringify({ mcpServers: { [req.mcp.name]: server } }));
      // El usuario pidió usar Legion en el chat: sus herramientas no piden permiso.
      allowed.push(`mcp__${req.mcp.name}`);
    }
    if (allowed.length) {
      args.push('--allowedTools', allowed.join(','));
    }
    for (const dir of req.extraDirs ?? []) {
      args.push('--add-dir', dir);
    }

    const env: Record<string, string | undefined> = {};
    if (req.agent.configDir) {
      env.CLAUDE_CONFIG_DIR = req.agent.configDir;
    }

    return { command, args, env };
  }

  parseOutput(stdout: string, stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult {
    const records = extractJsonRecords(stdout);
    const sessionId = extractSessionIdFromRecords(records, fallbackSessionId);
    const text = resolveResponseText(records, stdout);
    const combined = `${stdout}\n${stderr}`;
    const isErrorFlag = records.some((r) => r.is_error === true);
    const failed = exitCode !== 0 || isErrorFlag;
    const rateLimited = detectRateLimit(failed, stderr, text);
    const errorMessage =
      failed
        ? stderr.trim() || text || `claude exited with code ${exitCode}`
        : null;

    return {
      text,
      externalSessionId: sessionId,
      exitCode: isErrorFlag && exitCode === 0 ? 1 : exitCode,
      rateLimited,
      errorMessage,
      rawOutput: combined.trim(),
      deniedActions: extractDeniedActions(records),
      deniedDetails: extractDeniedDetails(records),
    };
  }

  run(req: RunRequest): Promise<RunResult> {
    return req.onPermissionRequest ? this.runLive(req, req.onPermissionRequest) : executeCliAdapter(this, req);
  }

  /** Turno con diálogo: cada `can_use_tool` de Claude se le pregunta al usuario y el turno sigue con la respuesta. */
  private async runLive(
    req: RunRequest,
    ask: (request: LivePermissionRequest) => Promise<LivePermissionDecision>
  ): Promise<RunResult> {
    const spec = this.buildCommand(req);
    let finished = false;
    try {
      const proc = spawnInteractive(spec.command, spec.args, { cwd: req.cwd, env: spec.env, signal: req.signal }, (line) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.type === 'result') {
          // Fin del turno: cerrar stdin para que Claude termine.
          finished = true;
          proc.end();
          return;
        }
        if (msg.type !== 'control_request') return;
        const requestId = String(msg.request_id ?? '');
        const request = (msg.request ?? {}) as Record<string, unknown>;
        if (request.subtype !== 'can_use_tool') {
          // Pedido de control que Legion no maneja: contestar error para que Claude no quede esperando.
          proc.writeLine(
            JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'No soportado por Legion' } })
          );
          return;
        }
        const toolName = String(request.tool_name ?? request.display_name ?? 'herramienta');
        const input = (request.input && typeof request.input === 'object' ? request.input : {}) as Record<string, unknown>;
        const live = toLiveRequest(toolName, input);
        void ask(live)
          .catch((err: unknown): LivePermissionDecision => ({ approve: false, message: err instanceof Error ? err.message : String(err) }))
          .then((decision) => {
            if (finished) return;
            const response = decision.approve
              ? {
                  behavior: 'allow',
                  updatedInput: live.kind === 'question' ? { ...input, answers: decision.answers ?? {} } : input,
                }
              : { behavior: 'deny', message: decision.message || 'El usuario lo rechazó desde Legion.' };
            proc.writeLine(
              JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })
            );
          });
      });
      proc.writeLine(JSON.stringify({ type: 'user', message: { role: 'user', content: req.prompt } }));
      const out = await proc.done;
      finished = true;
      const res = this.parseOutput(out.stdout, out.stderr, out.exitCode, req.externalSessionId ?? null);
      // Los rechazos ya los decidió el usuario en vivo: no hay nada que volver a preguntar.
      return { ...res, deniedActions: [], deniedDetails: [] };
    } catch (err) {
      finished = true;
      const msg = err instanceof Error ? err.message : String(err);
      return {
        text: '',
        externalSessionId: req.externalSessionId ?? null,
        exitCode: 1,
        rateLimited: isRateLimitText(msg),
        errorMessage: msg,
        rawOutput: msg,
      };
    }
  }
}

/** Traduce un `can_use_tool` de Claude al pedido genérico de Legion. */
export function toLiveRequest(toolName: string, input: Record<string, unknown>): LivePermissionRequest {
  if (toolName === 'ExitPlanMode') {
    return { kind: 'plan', toolName, details: ['Salir de modo plan y ejecutar'], plan: typeof input.plan === 'string' ? input.plan : '' };
  }
  if (toolName === 'AskUserQuestion' && Array.isArray(input.questions)) {
    const questions: CliQuestion[] = input.questions
      .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
      .map((q) => ({
        question: String(q.question ?? ''),
        header: typeof q.header === 'string' ? q.header : undefined,
        multiSelect: q.multiSelect === true,
        options: (Array.isArray(q.options) ? q.options : [])
          .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
          .map((o) => ({ label: String(o.label ?? ''), description: typeof o.description === 'string' ? o.description : undefined })),
      }));
    return { kind: 'question', toolName, details: questions.map((q) => q.question), questions };
  }
  let target: string | undefined;
  for (const k of ['command', 'file_path', 'path', 'notebook_path', 'url', 'pattern']) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) {
      target = v.trim();
      break;
    }
  }
  const short = target && target.length > 200 ? `${target.slice(0, 200)}…` : target;
  return { kind: 'tool', toolName, details: [short ? `${toolName} (${short})` : toolName] };
}
