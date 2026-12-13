import type { CliModelOption, CliQuestion } from '@legion/shared';
import { executeCliAdapter, extractSessionIdFromRecords } from './cli-base.js';
import { resolveExecutable, spawnInteractive, type InteractiveProcess } from './discovery.js';
import {
  detectRateLimit,
  extractJsonRecords,
  isLegionTool,
  isRateLimitText,
  type AgentAdapter,
  type CommandCatalog,
  type CommandSpec,
  type LivePermissionDecision,
  type LivePermissionRequest,
  type RunRequest,
  type RunResult,
} from './types.js';

/** Modelo "default": no se le pasa modelo a Codex y usa el de la cuenta (config.toml). */
export const CODEX_DEFAULT_MODEL = 'default';
/** Proveedores locales que trae Codex: `ollama/gemma4:12b` → modelProvider ollama, model gemma4:12b. */
const LOCAL_PROVIDERS = new Set(['ollama', 'lmstudio']);

type PermissionMode = NonNullable<RunRequest['permissionMode']>;

/** Modos de Legion → política de Codex (sandbox + cuándo pedir aprobación). */
export function codexPolicy(mode: PermissionMode | undefined): { sandbox: string; approvalPolicy: string } {
  if (mode === 'plan') return { sandbox: 'read-only', approvalPolicy: 'on-request' };
  if (mode === 'bypass') return { sandbox: 'danger-full-access', approvalPolicy: 'never' };
  // Igual que el preset "Auto" de Codex: escribe en el proyecto y pide aprobación para salir del sandbox.
  return { sandbox: 'workspace-write', approvalPolicy: 'on-request' };
}

export function parseCodexModel(spec: string | null | undefined): { model?: string; modelProvider?: string } {
  const trimmed = (spec ?? '').trim();
  if (!trimmed || trimmed === CODEX_DEFAULT_MODEL) return {};
  const slash = trimmed.indexOf('/');
  if (slash > 0 && LOCAL_PROVIDERS.has(trimmed.slice(0, slash))) {
    return { modelProvider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) };
  }
  return { model: trimmed };
}

/** `-c` de Codex para el MCP de Legion del turno (forma verificada con Codex 0.160). */
function codexMcpArgs(mcp: RunRequest['mcp']): string[] {
  if (!mcp) return [];
  const key = `mcp_servers.${mcp.name}`;
  return ['-c', `${key}.url=${JSON.stringify(mcp.url)}`, '-c', `${key}.http_headers={Authorization=${JSON.stringify(`Bearer ${mcp.token}`)}}`];
}

/** Args de `codex app-server`. Las comillas y llaves de `-c` exigen lanzar el codex.exe nativo, sin shell. */
export function buildAppServerArgs(req: RunRequest): string[] {
  return ['app-server', ...codexMcpArgs(req.mcp)];
}

/** Wrapper de npm (.cmd/.bat): corre con shell y cmd.exe rompe las comillas y llaves de `-c`. */
function isShellScript(command: string): boolean {
  return /\.(cmd|bat|ps1)$/i.test(command);
}

/** Nombre de la herramienta MCP en un pedido de aprobación de Codex (`mcpServer/elicitation/request`). */
function mcpToolOf(params: Record<string, unknown>, running: Map<string, { server: string; tool: string }>): string | null {
  const fromMessage = typeof params.message === 'string' ? /run tool "([^"]+)"/.exec(params.message)?.[1] : undefined;
  if (fromMessage) return fromMessage;
  const server = String(params.serverName ?? '');
  const tools = new Set([...running.values()].filter((c) => c.server === server).map((c) => c.tool));
  return tools.size === 1 ? [...tools][0] : null;
}

export class CodexAdapter implements AgentAdapter {
  readonly provider = 'codex' as const;
  // Codex lee prompts propios de ~/.codex/prompts (se invocan /prompts:nombre) y skills de ~/.codex/skills.
  // /compact y /review son métodos propios del app-server (no texto del turno).
  readonly commandCatalog: CommandCatalog = {
    builtins: [
      { name: 'compact', description: 'Resume la conversación para liberar contexto (thread/compact/start).' },
      { name: 'review', description: 'Revisa los cambios sin commitear; con texto, revisa según esas instrucciones.' },
    ],
    dirs: [
      { base: 'workspace', path: '.codex/skills', kind: 'skills' },
      { base: 'home', path: '.codex/skills', kind: 'skills' },
      { base: 'home', path: '.codex/prompts', kind: 'commands' },
    ],
  };

  constructor(private readonly executableOverride?: string) {}

  private command(): string {
    return this.executableOverride || resolveExecutable('codex') || 'codex';
  }

  private env(req: RunRequest): Record<string, string | undefined> {
    // Perfiles aislados: cada cuenta con su CODEX_HOME (como CLAUDE_CONFIG_DIR en Claude).
    return req.agent.configDir ? { CODEX_HOME: req.agent.configDir } : {};
  }

  /** Modo clásico (sin diálogo): `codex exec --json`. */
  buildCommand(req: RunRequest): CommandSpec {
    const { sandbox } = codexPolicy(req.permissionMode);
    const { model, modelProvider } = parseCodexModel(req.agent.model);
    const args = ['exec'];
    if (req.externalSessionId) args.push('resume', req.externalSessionId);
    args.push('--json', '--skip-git-repo-check');
    if (req.permissionMode === 'bypass') args.push('--dangerously-bypass-approvals-and-sandbox');
    else args.push('-s', sandbox);
    if (model) args.push('-m', model);
    if (modelProvider) args.push('-c', `model_provider="${modelProvider}"`);
    for (const dir of req.extraDirs ?? []) args.push('--add-dir', dir);
    args.push(req.prompt);
    return { command: this.command(), args, env: this.env(req) };
  }

  parseOutput(stdout: string, stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult {
    const records = extractJsonRecords(stdout);
    let sessionId: string | null = null;
    let text = '';
    let error = '';
    for (const rec of records) {
      if (rec.type === 'thread.started' && typeof rec.thread_id === 'string') sessionId = rec.thread_id;
      const item = rec.item as Record<string, unknown> | undefined;
      if (rec.type === 'item.completed' && item?.type === 'agent_message' && typeof item.text === 'string') text = item.text;
      if ((rec.type === 'turn.failed' || rec.type === 'error') && !error) {
        const e = (rec.error ?? rec) as Record<string, unknown>;
        if (typeof e.message === 'string') error = e.message;
      }
    }
    const failed = exitCode !== 0 || Boolean(error && !text);
    const errorMessage = failed ? error || stderr.trim().split(/\r?\n/).pop() || `codex exited with code ${exitCode}` : null;
    return {
      text: text.trim(),
      externalSessionId: sessionId ?? extractSessionIdFromRecords(records, fallbackSessionId),
      exitCode: failed && exitCode === 0 ? 1 : exitCode,
      rateLimited: detectRateLimit(failed, error, stderr),
      errorMessage,
      rawOutput: `${stdout}\n${stderr}`.trim(),
    };
  }

  run(req: RunRequest): Promise<RunResult> {
    return req.onPermissionRequest ? this.runLive(req, req.onPermissionRequest) : executeCliAdapter(this, req);
  }

  /**
   * En vivo por `codex app-server` (protocolo oficial de Codex para clientes): Codex pausa el turno y pide
   * aprobación (comandos, cambios de archivos, permisos) o pregunta; Legion le contesta y el turno sigue.
   */
  private async runLive(
    req: RunRequest,
    ask: (request: LivePermissionRequest) => Promise<LivePermissionDecision>
  ): Promise<RunResult> {
    const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
    const fileChanges = new Map<string, string[]>();
    const mcpCalls = new Map<string, { server: string; tool: string }>();
    let nextId = 1;
    let proc: InteractiveProcess | null = null;
    let exited = false;
    let deltas = '';
    let lastMessage = '';
    let turnError = '';
    let threadId = '';
    let turnId = '';
    let reviewText = '';
    let compacted = false;
    const slash = /^\/(compact|review)\b\s*([\s\S]*)$/.exec(req.prompt.trim());
    const special = slash?.[1] as 'compact' | 'review' | undefined;
    let finishTurn!: (status: string) => void;
    const turnDone = new Promise<string>((resolve) => (finishTurn = resolve));

    const send = (msg: Record<string, unknown>) => proc?.writeLine(JSON.stringify(msg));
    const call = (method: string, params: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        if (exited) return reject(new Error('Codex terminó antes de responder.'));
        const id = nextId++;
        pending.set(id, { resolve, reject });
        send({ id, method, params });
      });

    const answer = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
      const autoApprove = req.permissionMode === 'bypass';
      if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
        if (autoApprove) return { decision: 'accept' };
        const isCommand = method.startsWith('item/commandExecution');
        const actions = Array.isArray(params.commandActions) ? (params.commandActions as Array<Record<string, unknown>>) : [];
        const command = String(actions[0]?.command ?? params.command ?? '').trim();
        const files = fileChanges.get(String(params.itemId ?? '')) ?? [];
        const target = isCommand ? command : files.join(', ') || String(params.grantRoot ?? '');
        const label = isCommand ? 'Comando' : 'Editar';
        const reason = typeof params.reason === 'string' && params.reason.trim() ? ` — ${params.reason.trim()}` : '';
        const decision = await ask({
          kind: 'tool',
          toolName: isCommand ? 'commandExecution' : 'fileChange',
          details: [`${label}${target ? ` (${short(target)})` : ''}${reason}`],
        });
        return { decision: decision.approve ? 'accept' : 'decline' };
      }
      if (method === 'item/permissions/requestApproval') {
        const permissions = (params.permissions ?? {}) as Record<string, unknown>;
        if (autoApprove) return { permissions, scope: 'turn' };
        const decision = await ask({
          kind: 'tool',
          toolName: 'permissions',
          details: [`Permisos extra${typeof params.reason === 'string' ? ` — ${params.reason}` : ''}: ${short(JSON.stringify(permissions))}`],
        });
        return { permissions: decision.approve ? permissions : {}, scope: 'turn' };
      }
      if (method === 'item/tool/requestUserInput') {
        const raw = (Array.isArray(params.questions) ? params.questions : []) as Array<Record<string, unknown>>;
        const questions: CliQuestion[] = raw.map((q) => ({
          question: String(q.question ?? ''),
          header: typeof q.header === 'string' ? q.header : undefined,
          options: ((Array.isArray(q.options) ? q.options : []) as Array<Record<string, unknown>>).map((o) => ({
            label: String(o.label ?? ''),
            description: typeof o.description === 'string' ? o.description : undefined,
          })),
        }));
        const decision = await ask({ kind: 'question', toolName: 'requestUserInput', details: questions.map((q) => q.question), questions });
        const answers: Record<string, { answers: string[] }> = {};
        raw.forEach((q, i) => {
          const picked = decision.approve ? decision.answers?.[questions[i].question] : undefined;
          answers[String(q.id ?? i)] = { answers: picked ? picked.split(', ') : [] };
        });
        return { answers };
      }
      if (method === 'mcpServer/elicitation/request') {
        const meta = (params._meta ?? {}) as Record<string, unknown>;
        // Otros pedidos de servidores MCP (formularios): Legion no los muestra.
        if (meta.codex_approval_kind !== 'mcp_tool_call') return { action: 'decline' };
        const server = String(params.serverName ?? '');
        const tool = mcpToolOf(params, mcpCalls);
        // El usuario pidió usar Legion en el chat: sus herramientas no piden permiso.
        if (autoApprove || (server === 'legion' && tool && !tool.startsWith('mcp__') && isLegionTool(tool))) return { action: 'accept', content: {} };
        const message = typeof params.message === 'string' ? params.message.trim() : '';
        const decision = await ask({
          kind: 'tool',
          toolName: tool ? `mcp__${server}__${tool}` : `mcp__${server}`,
          details: [`MCP ${server}${tool ? ` (${tool})` : ''}${message ? ` — ${short(message)}` : ''}`],
        });
        return decision.approve ? { action: 'accept', content: {} } : { action: 'decline' };
      }
      throw new Error(`Legion no soporta ${method}`);
    };

    const onLine = (line: string) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      const method = typeof msg.method === 'string' ? msg.method : undefined;
      if (!method && msg.id !== undefined) {
        const waiter = pending.get(Number(msg.id));
        if (!waiter) return;
        pending.delete(Number(msg.id));
        const error = msg.error as { message?: string } | undefined;
        if (error) waiter.reject(new Error(error.message || 'Error de Codex'));
        else waiter.resolve((msg.result ?? {}) as Record<string, unknown>);
        return;
      }
      if (!method) return;
      const params = (msg.params ?? {}) as Record<string, unknown>;
      if (msg.id !== undefined) {
        void answer(method, params).then(
          (result) => send({ id: msg.id, result }),
          (err: unknown) => send({ id: msg.id, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } })
        );
        return;
      }
      if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') deltas += params.delta;
      else if (method === 'item/started' || method === 'item/completed') {
        const item = (params.item ?? {}) as Record<string, unknown>;
        if (item.type === 'mcpToolCall') {
          if (method === 'item/started') mcpCalls.set(String(item.id ?? ''), { server: String(item.server ?? ''), tool: String(item.tool ?? '') });
          else mcpCalls.delete(String(item.id ?? ''));
        }
        if (item.type === 'fileChange' && Array.isArray(item.changes)) {
          fileChanges.set(
            String(item.id ?? ''),
            (item.changes as Array<Record<string, unknown>>).map((c) => String(c.path ?? '')).filter(Boolean)
          );
        }
        if (method === 'item/completed' && item.type === 'agentMessage' && typeof item.text === 'string') lastMessage = item.text;
        if (method === 'item/completed' && item.type === 'exitedReviewMode' && typeof item.review === 'string') reviewText = item.review;
        if (method === 'item/completed' && item.type === 'contextCompaction') compacted = true;
      } else if (method === 'thread/compacted') {
        compacted = true;
        if (special === 'compact') finishTurn('completed');
      } else if (method === 'turn/completed') {
        const turn = (params.turn ?? {}) as Record<string, unknown>;
        const items = (Array.isArray(turn.items) ? turn.items : []) as Array<Record<string, unknown>>;
        const final = [...items].reverse().find((i) => i.type === 'agentMessage' && typeof i.text === 'string');
        if (final) lastMessage = String(final.text);
        const err = turn.error as { message?: string } | null | undefined;
        if (err?.message) turnError = err.message;
        finishTurn(String(turn.status ?? 'completed'));
      }
    };

    let stderrOut = '';
    try {
      const command = this.command();
      // Sin el codex.exe nativo (solo el wrapper de npm) la sesión sigue sin el MCP de Legion.
      const args = buildAppServerArgs(isShellScript(command) ? { ...req, mcp: undefined } : req);
      proc = spawnInteractive(command, args, { cwd: req.cwd, env: this.env(req), signal: req.signal }, onLine);
      const done = proc.done.then(
        (out) => {
          exited = true;
          stderrOut = out.stderr;
          for (const w of pending.values()) w.reject(new Error(`Codex terminó (código ${out.exitCode}).`));
          pending.clear();
          finishTurn('failed');
        },
        (err: unknown) => {
          exited = true;
          for (const w of pending.values()) w.reject(err instanceof Error ? err : new Error(String(err)));
          pending.clear();
          finishTurn('failed');
        }
      );

      await call('initialize', { clientInfo: { name: 'legion', version: '0.2.0' } });
      send({ method: 'initialized' });

      const { sandbox, approvalPolicy } = codexPolicy(req.permissionMode);
      const { model, modelProvider } = parseCodexModel(req.agent.model);
      const threadParams: Record<string, unknown> = { cwd: req.cwd, sandbox, approvalPolicy };
      if (model) threadParams.model = model;
      if (modelProvider) threadParams.modelProvider = modelProvider;
      if (req.extraDirs?.length) threadParams.config = { sandbox_workspace_write: { writable_roots: req.extraDirs } };

      let thread: Record<string, unknown> | undefined;
      if (req.externalSessionId) {
        thread = await call('thread/resume', { ...threadParams, threadId: req.externalSessionId, excludeTurns: true }).catch(() => undefined);
      }
      if (!thread) thread = await call('thread/start', threadParams);
      threadId = String((thread.thread as Record<string, unknown> | undefined)?.id ?? req.externalSessionId ?? '');

      req.signal?.addEventListener(
        'abort',
        () => {
          if (turnId) send({ id: nextId++, method: 'turn/interrupt', params: { threadId, turnId } });
        },
        { once: true }
      );

      let started: Record<string, unknown>;
      if (special === 'compact') {
        started = await call('thread/compact/start', { threadId });
      } else if (special === 'review') {
        const instructions = slash?.[2]?.trim();
        started = await call('review/start', {
          threadId,
          target: instructions ? { type: 'custom', instructions } : { type: 'uncommittedChanges' },
        });
      } else {
        started = await call('turn/start', { threadId, input: [{ type: 'text', text: req.prompt, text_elements: [] }] });
      }
      turnId = String((started.turn as Record<string, unknown> | undefined)?.id ?? '');
      const status = await turnDone;
      proc.kill();
      await done;

      const text = (
        reviewText ||
        lastMessage ||
        deltas ||
        (special === 'compact' && compacted && status !== 'failed' ? 'Conversación compactada.' : '')
      ).trim();
      const failed = status === 'failed' || (!text && Boolean(turnError));
      const errorMessage = failed ? turnError || lastLine(stderrOut) || 'Codex no pudo completar el turno.' : null;
      return {
        text,
        externalSessionId: threadId || null,
        exitCode: failed ? 1 : 0,
        rateLimited: detectRateLimit(failed, turnError),
        errorMessage,
        rawOutput: text,
        deniedActions: [],
        deniedDetails: [],
      };
    } catch (err) {
      proc?.kill();
      const msg = err instanceof Error ? err.message : String(err);
      return {
        text: (lastMessage || deltas).trim(),
        externalSessionId: threadId || req.externalSessionId || null,
        exitCode: 1,
        rateLimited: isRateLimitText(msg),
        errorMessage: msg || lastLine(stderrOut) || 'Error de Codex',
        rawOutput: stderrOut,
      };
    }
  }
}

function short(s: string): string {
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

function lastLine(s: string): string {
  return s.trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
}

/** Modelos de la cuenta de Codex, pedidos al propio CLI (`model/list` del app-server). */
export async function listCodexModels(executable: string, timeoutMs = 15_000): Promise<CliModelOption[]> {
  const models: CliModelOption[] = [{ id: CODEX_DEFAULT_MODEL, label: 'Predeterminado de la cuenta' }];
  let proc: InteractiveProcess | null = null;
  const result = await new Promise<Record<string, unknown> | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    proc = spawnInteractive(executable, ['app-server'], { cwd: process.cwd() }, (line) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.id === 1) {
        proc?.writeLine(JSON.stringify({ method: 'initialized' }));
        proc?.writeLine(JSON.stringify({ id: 2, method: 'model/list', params: {} }));
      } else if (msg.id === 2) {
        clearTimeout(timer);
        resolve((msg.result ?? null) as Record<string, unknown> | null);
      }
    });
    proc.done.catch(() => resolve(null));
    proc.writeLine(JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'legion', version: '0.2.0' } } }));
  });
  (proc as InteractiveProcess | null)?.kill();
  const list = (Array.isArray(result?.data) ? result?.data : Array.isArray(result?.models) ? result?.models : []) as Array<
    Record<string, unknown>
  >;
  for (const m of list) {
    const id = String(m.model ?? m.id ?? '');
    if (!id || models.some((x) => x.id === id)) continue;
    models.push({ id, label: String(m.displayName ?? m.display_name ?? id) });
  }
  return models;
}
