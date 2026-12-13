import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawnInteractive, type InteractiveProcess } from './discovery.js';
import {
  detectRateLimit,
  isLegionTool,
  type LivePermissionDecision,
  type LivePermissionRequest,
  type RunRequest,
  type RunResult,
} from './types.js';

/**
 * Cliente ACP (Agent Client Protocol, JSON-RPC por stdio) compartido por los CLIs que lo implementan
 * (`agy acp`, `opencode acp`, `gemini --acp`). Es el protocolo oficial de cada CLI para que un cliente
 * maneje el turno: el CLI pausa y pide permiso con `session/request_permission`, y Legion le contesta.
 * Lo que cambia entre CLIs (comando, nombres de modo, env) lo decide cada adapter.
 */
export interface AcpTurnOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
  prompt: string;
  /** Conversación del CLI a retomar (las de `-p` también sirven). */
  sessionId?: string | null;
  /** Modo del CLI para el turno (`session/set_mode`); se ignora si el CLI no lo ofrece. */
  modeId?: string | null;
  /** Modelo del CLI para el turno (`session/set_model`); se ignora si el CLI no lo acepta. */
  modelId?: string | null;
  extraDirs?: string[];
  /** Servidores MCP de la sesión: van en `session/new`, `session/load` y `session/resume`. */
  mcpServers?: AcpMcpServer[];
  /**
   * Espera propia del CLI a que sus `mcpServers` estén listos, justo antes de `session/prompt` (solo si hay).
   * Recibe cómo pedirle algo al CLI; tiene que acotar su propia espera.
   */
  waitForMcp?: (request: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>, sessionId: string) => Promise<void>;
  /** "Sin preguntar": Legion aprueba solo cada pedido, sin mostrarlo. */
  autoApprove?: boolean;
  onPermissionRequest?: (request: LivePermissionRequest) => Promise<LivePermissionDecision>;
}

export interface AcpMcpServer {
  type: 'http';
  name: string;
  url: string;
  headers: Array<{ name: string; value: string }>;
}

/** `RunRequest.mcp` → servidor MCP por HTTP en la forma de ACP (verificada con agy y Qwen). */
export function acpMcpServers(mcp: RunRequest['mcp']): AcpMcpServer[] | undefined {
  if (!mcp) return undefined;
  return [{ type: 'http', name: mcp.name, url: mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${mcp.token}` }] }];
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PermissionOption {
  optionId: string;
  name?: string;
  kind?: string;
}

const PROTOCOL_VERSION = 1;

export async function runAcpTurn(opts: AcpTurnOptions): Promise<RunResult> {
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const toolCalls = new Map<string, Record<string, unknown>>();
  let nextId = 1;
  let collecting = false;
  let text = '';
  let proc: InteractiveProcess | null = null;
  let exited = false;
  let lastUpdateAt = Date.now();

  const send = (msg: JsonRpcMessage) => proc?.writeLine(JSON.stringify({ jsonrpc: '2.0', ...msg }));
  const call = <T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (exited) {
        reject(new Error('El CLI terminó antes de responder.'));
        return;
      }
      const id = nextId++;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      send({ id, method, params });
    });

  const onAgentRequest = async (msg: JsonRpcMessage): Promise<void> => {
    const params = msg.params ?? {};
    try {
      let result: unknown;
      switch (msg.method) {
        case 'session/request_permission':
          result = await answerPermission(params, toolCalls, opts);
          break;
        case 'fs/read_text_file':
          result = readTextFile(params);
          break;
        case 'fs/write_text_file':
          // El permiso ya lo pidió el CLI (y se respondió) antes de pedir la escritura.
          writeTextFile(params);
          result = null;
          break;
        default:
          send({ id: msg.id, error: { code: -32601, message: `Legion no soporta ${msg.method}` } });
          return;
      }
      send({ id: msg.id, result });
    } catch (err) {
      send({ id: msg.id, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
    }
  };

  const onLine = (line: string) => {
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(line) as JsonRpcMessage;
    } catch {
      return;
    }
    if (msg.method === undefined && msg.id !== undefined) {
      const waiter = pending.get(Number(msg.id));
      if (!waiter) return;
      pending.delete(Number(msg.id));
      if (msg.error) waiter.reject(new Error(formatRpcError(msg.error)));
      else waiter.resolve(msg.result ?? {});
      return;
    }
    if (msg.method === 'session/update') {
      lastUpdateAt = Date.now();
      const update = (msg.params?.update ?? {}) as Record<string, unknown>;
      const kind = update.sessionUpdate;
      if (kind === 'tool_call' || kind === 'tool_call_update') {
        const id = String(update.toolCallId ?? '');
        if (id) toolCalls.set(id, { ...(toolCalls.get(id) ?? {}), ...stripEmpty(update) });
      } else if (kind === 'agent_message_chunk' && collecting) {
        const content = update.content as Record<string, unknown> | undefined;
        if (content?.type === 'text' && typeof content.text === 'string') text += content.text;
      }
      return;
    }
    if (msg.method !== undefined && msg.id !== undefined) void onAgentRequest(msg);
  };

  let stderrOut = '';
  let exitCode = 0;
  try {
    proc = spawnInteractive(opts.command, opts.args, { cwd: opts.cwd, env: opts.env, signal: opts.signal }, onLine);
    const done = proc.done.then(
      (out) => {
        exited = true;
        stderrOut = out.stderr;
        exitCode = out.exitCode;
        for (const w of pending.values()) w.reject(new Error(lastLine(out.stderr) || `El CLI terminó (código ${out.exitCode}).`));
        pending.clear();
      },
      (err: unknown) => {
        exited = true;
        for (const w of pending.values()) w.reject(err instanceof Error ? err : new Error(String(err)));
        pending.clear();
      }
    );

    const init = await call('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
    });
    const caps = (init.agentCapabilities ?? {}) as Record<string, unknown>;
    const sessionCaps = (caps.sessionCapabilities ?? caps.session_capabilities ?? {}) as Record<string, unknown>;
    const base: Record<string, unknown> = { cwd: opts.cwd, mcpServers: opts.mcpServers ?? [] };
    if (opts.extraDirs?.length && sessionCaps.additionalDirectories) base.additionalDirectories = opts.extraDirs;

    let sessionId = '';
    let session: Record<string, unknown> = {};
    if (opts.sessionId) {
      try {
        // resume no repite el historial; load sí (por eso no se junta texto hasta el prompt).
        const method = sessionCaps.resume ? 'session/resume' : caps.loadSession ? 'session/load' : null;
        if (method) {
          session = await call(method, { ...base, sessionId: opts.sessionId });
          sessionId = opts.sessionId;
        }
      } catch {
        sessionId = '';
      }
    }
    if (!sessionId) {
      session = await call('session/new', base);
      sessionId = String(session.sessionId ?? '');
    }

    const modes = (session.modes as { availableModes?: Array<{ id: string }>; currentModeId?: string } | undefined) ?? undefined;
    if (opts.modeId && modes?.availableModes?.some((m) => m.id === opts.modeId) && modes.currentModeId !== opts.modeId) {
      await call('session/set_mode', { sessionId, modeId: opts.modeId });
    }
    if (opts.modelId) {
      const models = session.models as { currentModelId?: string } | undefined;
      if (models?.currentModelId !== opts.modelId) {
        // Si el CLI no acepta el modelo, sigue con el suyo: mejor responder que fallar el turno.
        await call('session/set_model', { sessionId, modelId: opts.modelId }).catch(() => undefined);
      }
    }

    if (opts.mcpServers?.length && opts.waitForMcp) {
      await opts.waitForMcp((method, params) => call(method, params), sessionId).catch(() => undefined);
    }

    if (opts.signal) {
      opts.signal.addEventListener('abort', () => send({ method: 'session/cancel', params: { sessionId } }), { once: true });
    }

    collecting = true;
    const result = await call<{ stopReason?: string }>('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: opts.prompt }],
    });
    // Algunos CLIs (opencode) mandan los últimos fragmentos después de responder el prompt: esperar a que paren.
    await waitForQuiet(() => lastUpdateAt, () => exited);
    collecting = false;
    proc.end();
    proc.kill();
    await done;

    const stop = result.stopReason ?? 'end_turn';
    const failed = stop === 'refusal';
    return {
      text: text.trim(),
      externalSessionId: sessionId || opts.sessionId || null,
      exitCode: failed ? 1 : 0,
      rateLimited: false,
      errorMessage: failed ? 'El CLI rechazó el pedido.' : null,
      rawOutput: text,
      deniedActions: [],
      deniedDetails: [],
    };
  } catch (err) {
    proc?.kill();
    const msg = err instanceof Error ? err.message : String(err);
    const detail = msg || lastLine(stderrOut) || 'Error del CLI';
    return {
      text: text.trim(),
      externalSessionId: opts.sessionId ?? null,
      exitCode: exitCode || 1,
      rateLimited: detectRateLimit(true, detail, stderrOut),
      errorMessage: detail,
      rawOutput: `${text}\n${stderrOut}`.trim(),
    };
  }
}

async function answerPermission(
  params: Record<string, unknown>,
  toolCalls: Map<string, Record<string, unknown>>,
  opts: AcpTurnOptions
): Promise<{ outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' } }> {
  const options = (Array.isArray(params.options) ? params.options : []) as PermissionOption[];
  const pick = (kinds: string[]) => options.find((o) => o.kind && kinds.includes(o.kind));
  const allow = pick(['allow_once']) ?? pick(['allow_always']);
  const reject = pick(['reject_once']) ?? pick(['reject_always']);
  const selected = (o: PermissionOption | undefined) =>
    o ? { outcome: { outcome: 'selected' as const, optionId: o.optionId } } : { outcome: { outcome: 'cancelled' as const } };

  const call = (params.toolCall ?? {}) as Record<string, unknown>;
  // El usuario pidió usar Legion en el chat: sus herramientas no piden permiso.
  if (opts.autoApprove || legionToolName(call)) return selected(allow);
  if (!opts.onPermissionRequest) return selected(reject);

  const known = toolCalls.get(String(call.toolCallId ?? '')) ?? {};
  const merged = { ...known, ...stripEmpty(call) };
  const decision = await opts.onPermissionRequest(toLivePermission(merged));
  return selected(decision.approve ? allow : reject);
}

/**
 * Herramienta del MCP de Legion en un pedido de permiso ACP, solo si el payload la identifica sin dudas
 * (sondeo 2026-12-13); si no, null y se pregunta como cualquier permiso.
 * - agy: `name: 'call_mcp_tool'` con `rawInput.ServerName` y `rawInput.ToolName`.
 * - Qwen: `_meta.toolName` = `mcp__<servidor>__<herramienta>`.
 */
export function legionToolName(toolCall: Record<string, unknown>): string | null {
  const meta = (toolCall._meta ?? {}) as Record<string, unknown>;
  // Nombre completo exacto (mcp__legion__<herramienta>): así un servidor `legion__x` no pasa.
  if (typeof meta.toolName === 'string' && meta.toolName.startsWith('mcp__') && isLegionTool(meta.toolName)) {
    return meta.toolName;
  }
  const input = (toolCall.rawInput ?? {}) as Record<string, unknown>;
  const tool = input.ToolName;
  if (toolCall.name === 'call_mcp_tool' && input.ServerName === 'legion' && typeof tool === 'string' && !tool.startsWith('mcp__') && isLegionTool(tool)) {
    return tool;
  }
  return null;
}

/** Pedido de ACP → pedido genérico de Legion: qué herramienta y sobre qué (comando, archivo). */
export function toLivePermission(toolCall: Record<string, unknown>): LivePermissionRequest {
  const kind = typeof toolCall.kind === 'string' ? toolCall.kind : '';
  const title = typeof toolCall.title === 'string' && toolCall.title.trim() ? toolCall.title.trim() : '';
  const meta = (toolCall._meta ?? {}) as Record<string, unknown>;
  // Qwen trae el nombre de la herramienta solo en _meta.toolName (p. ej. mcp__github__create_issue).
  const name = typeof toolCall.name === 'string' ? toolCall.name : typeof meta.toolName === 'string' ? meta.toolName : '';
  const toolName = name || kind || title || 'herramienta';
  const input = (toolCall.rawInput ?? toolCall.args ?? {}) as Record<string, unknown>;
  let target: string | undefined;
  for (const k of ['command', 'CommandLine', 'cmd', 'file_path', 'filePath', 'path', 'Path', 'url', 'pattern']) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) {
      target = v.trim();
      break;
    }
  }
  if (!target && Array.isArray(toolCall.locations)) {
    const loc = toolCall.locations[0] as Record<string, unknown> | undefined;
    if (typeof loc?.path === 'string') target = loc.path;
  }
  const label = KIND_LABELS[kind] ?? (title || toolName);
  const what = target ?? (title && title !== label ? title : undefined);
  const short = what && what.length > 200 ? `${what.slice(0, 200)}…` : what;
  return { kind: 'tool', toolName, details: [short ? `${label} (${short})` : label] };
}

const KIND_LABELS: Record<string, string> = {
  edit: 'Editar',
  delete: 'Borrar',
  move: 'Mover',
  execute: 'Comando',
  fetch: 'Acceso web',
};

function readTextFile(params: Record<string, unknown>): { content: string } {
  const path = String(params.path ?? '');
  const content = readFileSync(path, 'utf8');
  const line = typeof params.line === 'number' ? params.line : null;
  const limit = typeof params.limit === 'number' ? params.limit : null;
  if (line === null && limit === null) return { content };
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, (line ?? 1) - 1);
  return { content: lines.slice(start, limit !== null ? start + limit : undefined).join('\n') };
}

function writeTextFile(params: Record<string, unknown>): void {
  const path = String(params.path ?? '');
  if (!path) throw new Error('Falta la ruta del archivo.');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, String(params.content ?? ''), 'utf8');
}

function stripEmpty(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

function formatRpcError(error: { message?: string; data?: unknown }): string {
  const data = error.data;
  const extra =
    typeof data === 'string'
      ? data
      : data && typeof data === 'object' && typeof (data as Record<string, unknown>).message === 'string'
        ? String((data as Record<string, unknown>).message)
        : '';
  return [error.message, extra].filter(Boolean).join(': ') || 'Error del CLI';
}

const QUIET_MS = 400;
const QUIET_MAX_MS = 3000;

async function waitForQuiet(lastAt: () => number, gone: () => boolean): Promise<void> {
  const start = Date.now();
  while (!gone() && Date.now() - start < QUIET_MAX_MS && Date.now() - lastAt() < QUIET_MS) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

function lastLine(s: string): string {
  return s.trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
}
