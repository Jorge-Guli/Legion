import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  ACTIVE_CHILD_STATUSES,
  CHATS_WORKSPACE_ID,
  DEFAULT_AGENT_PRESETS,
  type AgentProfile,
  type ChatSession,
  type CliCommand,
  type Message,
  type MessageOrigin,
  type PermissionMode,
  type Workspace,
  type WorkspaceMode,
  type WsEvent,
} from '@legion/shared';
import type { AdapterRegistry } from '../adapters/registry.js';
import type { LivePermissionDecision, LivePermissionRequest } from '../adapters/types.js';
import type { LegionRepository } from '../db/repositories.js';
import type { McpTokens } from './mcp-tokens.js';
import { buildPrompt, buildSessionContext } from './prompt-builder.js';
import { listCliCommands } from './cli-commands.js';

export const PERMISSION_LABELS: Record<PermissionMode, string> = {
  plan: 'Solo lectura',
  auto: 'Puede trabajar',
  bypass: 'Sin preguntar',
};

export interface SessionServiceOptions {
  /** Base del servidor (para la URL del Free Pool integrado al sembrar cuentas). */
  apiBaseUrl?: string;
  /**
   * Clave con la que el CLI le habla al proxy de cuentas de este daemon (`/v1/accounts/:id`).
   * Las cuentas de agregador pasan por ahí para que un 429 corte el turno con un aviso en vez de
   * dejar al CLI reintentando para siempre; la clave real de la cuenta no sale del daemon.
   */
  proxyToken?: string;
  /**
   * Último error con el que el proxy (de cuentas o del pool) cortó un pedido desde `since`, y lo borra.
   * El CLI a veces termina el turno sin contar por qué: así el chat muestra el motivo real.
   */
  takeEndpointError?: (key: string, since: number) => string | null;
  /** MCP de Legion para las sesiones principales: tokens por turno y URL del servidor (null si aún no escucha). */
  mcp?: { tokens: McpTokens; url: () => string | null };
}

/** Cómo terminó un turno, para quien lo espera (p. ej. las sesiones hijas). */
export type TurnOutcome = 'terminada' | 'error' | 'limite' | 'detenida' | 'esperando';

/**
 * Legion guarda las cuentas y las conversaciones; cada CLI hace su trabajo (agentes, tools, subagentes).
 * Una sesión es una conversación de un proyecto: se le puede cambiar la cuenta y el modelo en cualquier
 * momento y la cuenta nueva recibe lo que no vio. Sesiones distintas corren en paralelo; dentro de una
 * sesión los turnos van en cola.
 */
export class SessionService extends EventEmitter {
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly pending = new Map<string, number>();
  /** Turnos en curso por cuenta, para no marcarla `ready` mientras otra sesión la usa. */
  private readonly accountBusy = new Map<string, number>();
  /** Pedidos en vivo: el CLI está pausado esperando la respuesta (id del mensaje → cómo contestarle). */
  private readonly livePending = new Map<string, (decision: LivePermissionDecision) => void>();
  /** Turno en curso por sesión, para poder detenerlo. */
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly repo: LegionRepository,
    private readonly adapters: AdapterRegistry,
    private readonly opts: SessionServiceOptions = {}
  ) {
    super();
  }

  emitWs(event: WsEvent): void {
    this.emit('ws', event);
  }

  seedDefaultAccountsIfEmpty(): AgentProfile[] {
    const existing = this.repo.listAgents();
    if (existing.length > 0) return existing;
    const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
    return DEFAULT_AGENT_PRESETS.map((preset) =>
      this.repo.createAgent({
        id: preset.id,
        name: preset.name,
        provider: preset.provider,
        model: preset.model,
        configDir: preset.defaultConfigDirSuffix ? join(homeDir, preset.defaultConfigDirSuffix) : null,
        baseUrl: preset.defaultBaseUrl ?? null,
        endpointPreset: preset.endpointPreset ?? null,
      })
    );
  }

  createWorkspace(input: { path: string; name?: string; mode?: WorkspaceMode }): Workspace {
    const absPath = resolve(input.path);
    if (!existsSync(absPath)) mkdirSync(absPath, { recursive: true });
    const existing = this.repo.getWorkspaceByPath(absPath);
    if (existing) return existing;

    const git = detectGit(absPath);
    return this.repo.createWorkspace({
      name: input.name || basename(absPath),
      path: absPath,
      mode: git?.mode ?? 'folder',
      defaultBranch: git?.branch ?? 'main',
    });
  }

  /**
   * URL y clave que recibe el CLI. Las cuentas con endpoint (también la de FreeLLMAPI, cuyo puerto cambia)
   * pasan por el proxy de cuentas del daemon, que conoce la URL y la clave reales.
   */
  private endpointFor(account: AgentProfile): { baseUrl: string | null; apiKey: string | null } {
    const api = this.opts.apiBaseUrl?.replace(/\/+$/, '');
    if (account.baseUrl && api && this.opts.proxyToken) {
      return { baseUrl: `${api}/v1/accounts/${encodeURIComponent(account.id)}`, apiKey: this.opts.proxyToken };
    }
    return { baseUrl: account.baseUrl, apiKey: this.repo.getAgentApiKey(account.id) };
  }

  /** Proyectos con el modo (Git o carpeta) y la rama al día: pueden cambiar después de agregarlos (git init, checkout). */
  listWorkspaces(): Workspace[] {
    return this.repo.listWorkspaces().map((ws) => {
      const git = existsSync(ws.path) ? detectGit(ws.path) : null;
      if (!git || (git.mode === ws.mode && git.branch === ws.defaultBranch)) return ws;
      return this.repo.setWorkspaceGit(ws.id, git.mode, git.branch) ?? ws;
    });
  }

  /** Sesiones del proyecto. No crea ninguna: el usuario la crea desde el panel. */
  listSessions(workspaceId: string): ChatSession[] {
    return this.repo.listSessions(workspaceId);
  }

  /** Sesiones de todos los proyectos (incluido Chats), la más reciente primero. */
  listAllSessions(): ChatSession[] {
    return this.repo.listAllSessions();
  }

  /**
   * Asegura el workspace de Chats (sesiones sin proyecto) en `<dataDir>/chats`. Si cambió el dataDir,
   * actualiza la ruta; si otro proyecto ya usa esa carpeta, usa `<dataDir>/chats-legion` (o `-2`, `-3`...).
   */
  ensureChatsWorkspace(dataDir: string): Workspace {
    const candidates = (n: number) =>
      n === 0 ? resolve(dataDir, 'chats') : resolve(dataDir, n === 1 ? 'chats-legion' : `chats-legion-${n}`);
    let n = 0;
    let path = candidates(n);
    for (;;) {
      const taken = this.repo.getWorkspaceByPath(path);
      if (!taken || taken.id === CHATS_WORKSPACE_ID) break;
      path = candidates(++n);
    }
    if (!existsSync(path)) mkdirSync(path, { recursive: true });
    const existing = this.repo.getWorkspace(CHATS_WORKSPACE_ID);
    if (!existing) return this.repo.createWorkspace({ id: CHATS_WORKSPACE_ID, name: 'Chats', path, mode: 'folder' });
    if (existing.path === path) return existing;
    return this.repo.setWorkspacePath(CHATS_WORKSPACE_ID, path) ?? existing;
  }

  setAgentStatus(agentId: string, status: AgentProfile['status'], lastError: string | null = null): void {
    const updated = this.repo.updateAgent(agentId, { status, lastError });
    if (updated) this.emitWs({ type: 'agent:status', agent: updated });
  }

  /**
   * Mensaje del usuario a una sesión. Si trae cuenta/modelo/permisos, la sesión queda con esos valores
   * (así se cambia de cuenta o de modelo). Responde la cuenta elegida en la sesión.
   */
  async send(
    sessionId: string,
    input: { message: string; accountId?: string; model?: string | null; permissionMode?: PermissionMode }
  ): Promise<{ userMessage: Message; replyMessage: Message }> {
    let session = this.repo.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    if (input.accountId !== undefined || input.model !== undefined || input.permissionMode !== undefined) {
      if (input.accountId && !this.repo.getAgent(input.accountId)) {
        throw new Error(`Account not found: ${input.accountId}`);
      }
      session = this.updateSession(sessionId, {
        accountId: input.accountId,
        model: input.model,
        permissionMode: input.permissionMode,
      })!;
    }
    if (!session.accountId) throw new Error('Elegí una cuenta para esta sesión.');

    return this.enqueue(sessionId, () => this.runTurn(sessionId, input.message));
  }

  /**
   * Respuesta del usuario a un pedido de permiso del CLI. Al aprobar, la misma cuenta retoma su sesión del CLI
   * con esas herramientas habilitadas para ese turno. Al rechazar, solo queda registrado.
   */
  async answerApproval(
    messageId: string,
    approve: boolean,
    answers?: Record<string, string>
  ): Promise<{ message: Message; userMessage?: Message; replyMessage?: Message }> {
    const pending = this.repo.getMessage(messageId);
    if (!pending?.approval) throw new Error('No hay un pedido de permiso en ese mensaje.');
    if (pending.approval.status !== 'pending') throw new Error('Ese pedido de permiso ya fue respondido.');

    if (pending.approval.live) {
      // El CLI está pausado en medio del turno: se le contesta y sigue solo, sin relanzar nada.
      const resolve = this.livePending.get(messageId);
      if (!resolve) {
        const expired = this.repo.setApprovalStatus(messageId, 'expired')!;
        this.emitWs({ type: 'message:updated', message: expired });
        throw new Error('Ese turno ya terminó: el CLI no está esperando esta respuesta.');
      }
      this.livePending.delete(messageId);
      const message = this.repo.setApprovalStatus(messageId, approve ? 'approved' : 'rejected', approve ? answers : undefined)!;
      this.emitWs({ type: 'message:updated', message });
      resolve({ approve, answers });
      // Aprobar el plan es pedir que lo ejecute: la sesión deja "Solo lectura" para los turnos que siguen.
      if (approve && pending.approval.kind === 'plan') {
        const current = this.repo.getSession(pending.sessionId);
        if (current?.permissionMode === 'plan') this.updateSession(current.id, { permissionMode: 'auto' });
      }
      return { message };
    }

    const session = this.repo.getSession(pending.sessionId);
    if (!session) throw new Error(`Session not found: ${pending.sessionId}`);
    if (approve && session.accountId !== pending.accountId) {
      throw new Error('La sesión cambió de cuenta: el permiso era para otra. Volvé a esa cuenta para aprobarlo.');
    }
    const message = this.repo.setApprovalStatus(messageId, approve ? 'approved' : 'rejected')!;
    this.emitWs({ type: 'message:updated', message });
    if (!approve) return { message };

    const grant = pending.approval.actions;
    const text = `Permiso concedido para ${pending.approval.details.join(', ') || grant.join(', ')}. Seguí con lo que estabas haciendo.`;
    const turn = await this.enqueue(session.id, () => this.runTurn(session.id, text, grant));
    return { message, ...turn };
  }

  /**
   * Detiene el turno en curso de la sesión (como Esc/Ctrl+C en el CLI). Los pedidos en vivo pendientes se
   * rechazan para que el CLI no quede esperando. Los turnos que estaban en cola siguen después.
   */
  cancelTurn(sessionId: string): boolean {
    const controller = this.running.get(sessionId);
    if (!controller) return false;
    for (const message of this.repo.listMessages(sessionId)) {
      const resolve = message.approval?.live && message.approval.status === 'pending' ? this.livePending.get(message.id) : undefined;
      if (!resolve) continue;
      this.livePending.delete(message.id);
      const updated = this.repo.setApprovalStatus(message.id, 'expired');
      if (updated) this.emitWs({ type: 'message:updated', message: updated });
      resolve({ approve: false, message: 'El usuario detuvo el turno.' });
    }
    controller.abort();
    return true;
  }

  /** Comandos con barra del CLI de la cuenta elegida en la sesión, para el proyecto de la sesión. */
  listCommands(sessionId: string): CliCommand[] | null {
    const session = this.repo.getSession(sessionId);
    if (!session) return null;
    const account = session.accountId ? this.repo.getAgent(session.accountId) : null;
    const workspace = this.repo.getWorkspace(session.workspaceId);
    if (!account || !workspace) return [];
    return listCliCommands(this.adapters.get(account.provider).commandCatalog, workspace.path);
  }

  updateSession(
    id: string,
    patch: { title?: string; accountId?: string | null; model?: string | null; permissionMode?: PermissionMode }
  ): ChatSession | null {
    // Cambiar de cuenta sin elegir modelo: usar el de la cuenta.
    const current = this.repo.getSession(id);
    if (current && patch.accountId !== undefined && patch.accountId !== current.accountId && patch.model === undefined) {
      patch = { ...patch, model: null };
    }
    const session = this.repo.updateSession(id, patch);
    if (session) this.emitWs({ type: 'session:updated', session });
    return session;
  }

  deleteSession(id: string): boolean {
    const session = this.repo.getSession(id);
    if (!session) return false;
    if (this.repo.busySessions.has(id)) throw new Error('La sesión tiene un turno en curso; esperá a que termine.');
    // Una hija activa tiene (o espera) el lugar de escritura del proyecto y le debe un aviso a la principal.
    if (session.childStatus && ACTIVE_CHILD_STATUSES.includes(session.childStatus)) {
      throw new Error('La sesión hija está trabajando; detenela antes de borrarla.');
    }
    const children = this.repo.listChildSessions(id);
    if (children.some((c) => c.childStatus && ACTIVE_CHILD_STATUSES.includes(c.childStatus))) {
      throw new Error('La sesión tiene sesiones hijas trabajando; esperá a que terminen o detenelas.');
    }
    const deleted = this.repo.deleteSession(id);
    if (!deleted) return false;
    this.emitWs({ type: 'session:deleted', sessionId: id, workspaceId: session.workspaceId });
    // ON DELETE SET NULL suelta a las hijas en la base: la UI tiene que enterarse.
    for (const child of children) {
      const released = this.repo.getSession(child.id);
      if (released) this.emitWs({ type: 'session:updated', session: released });
    }
    return true;
  }

  /**
   * Mueve una sesión (con sus hijas) a otro proyecto; Chats es "sin proyecto". Devuelve null si la sesión o el
   * proyecto no existen. Los CLIs retoman desde la conversación en texto: sus sesiones quedaron en la carpeta vieja.
   */
  moveSession(id: string, workspaceId: string): ChatSession | null {
    const session = this.repo.getSession(id);
    if (!session || !this.repo.getWorkspace(workspaceId)) return null;
    if (session.workspaceId === workspaceId) return session;
    if (session.parentSessionId) {
      throw new Error('Una sesión hija trabaja en el proyecto de su principal: mové la principal.');
    }
    const busy = (s: ChatSession) => this.repo.busySessions.has(s.id) || this.isQueuedOrRunning(s.id);
    if (busy(session)) throw new Error('La sesión tiene un turno en curso; esperá a que termine.');
    const children = this.repo.listChildSessions(id);
    if (children.some((c) => busy(c) || (c.childStatus && ACTIVE_CHILD_STATUSES.includes(c.childStatus)))) {
      throw new Error('La sesión tiene sesiones hijas trabajando; esperá a que terminen o detenelas.');
    }
    this.repo.moveSessions([id, ...children.map((c) => c.id)], workspaceId);
    for (const moved of [id, ...children.map((c) => c.id)]) {
      const updated = this.repo.getSession(moved);
      if (updated) this.emitWs({ type: 'session:updated', session: updated });
    }
    return this.repo.getSession(id);
  }

  /**
   * Turno que lanza Legion (no el usuario): queda marcado con su origen y puede llevar contexto extra.
   * El texto puede ser una función: se evalúa cuando el turno sale de la cola (p. ej. para juntar avisos).
   */
  enqueueInternal(
    sessionId: string,
    text: string | (() => string),
    opts: { origin: MessageOrigin; extraContext?: string }
  ): Promise<{ userMessage: Message; replyMessage: Message }> {
    return this.enqueue(sessionId, () =>
      this.runTurn(sessionId, typeof text === 'function' ? text() : text, undefined, opts)
    );
  }

  /** Hay un turno en curso o esperando en la cola de la sesión. */
  isQueuedOrRunning(sessionId: string): boolean {
    return (this.pending.get(sessionId) ?? 0) > 0;
  }

  private enqueue<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    this.pending.set(sessionId, (this.pending.get(sessionId) ?? 0) + 1);
    this.setBusy(sessionId, true);
    const previous = this.queues.get(sessionId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    this.queues.set(sessionId, next);
    const done = () => {
      const left = (this.pending.get(sessionId) ?? 1) - 1;
      if (left > 0) {
        this.pending.set(sessionId, left);
        return;
      }
      this.pending.delete(sessionId);
      if (this.queues.get(sessionId) === next) this.queues.delete(sessionId);
      this.setBusy(sessionId, false);
    };
    next.then(done, done);
    return next;
  }

  private setBusy(sessionId: string, busy: boolean): void {
    if (busy) this.repo.busySessions.add(sessionId);
    else this.repo.busySessions.delete(sessionId);
    const session = this.repo.getSession(sessionId);
    if (session) this.emitWs({ type: 'session:updated', session });
  }

  /** Todo lo previo al CLI: resuelve sesión, cuenta y proyecto, arma el contexto y registra el mensaje del usuario. */
  private prepareTurn(sessionId: string, text: string, opts: { origin?: MessageOrigin; extraContext?: string }) {
    // Leer la sesión al momento del turno: la cuenta/modelo pueden haber cambiado mientras esperaba en cola.
    const session = this.repo.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const workspace = this.repo.getWorkspace(session.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${session.workspaceId}`);
    const account = session.accountId ? this.repo.getAgent(session.accountId) : null;
    if (!account) throw new Error('Elegí una cuenta para esta sesión.');
    const model = session.model || account.model;

    const cliSessionId = this.repo.getCliSessionId(session.id, account.id);
    // El contexto se arma ANTES de registrar el mensaje actual para no duplicarlo.
    const context = buildSessionContext({
      messages: this.repo.listMessages(session.id),
      accountId: account.id,
      hasSession: Boolean(cliSessionId),
      labelOf: messageLabeler(this.repo.listAgents()),
    });

    const userMessage = this.repo.createMessage({
      sessionId: session.id,
      role: 'user',
      content: text,
      accountId: account.id,
      model,
      ...(opts.origin ? { origin: opts.origin } : {}),
    });
    this.emitWs({ type: 'message:created', message: userMessage });
    return { session, workspace, account, model, cliSessionId, context, userMessage };
  }

  private async runTurn(
    sessionId: string,
    text: string,
    grant?: string[],
    opts: { origin?: MessageOrigin; extraContext?: string } = {}
  ): Promise<{ userMessage: Message; replyMessage: Message }> {
    let prepared: ReturnType<SessionService['prepareTurn']>;
    try {
      prepared = this.prepareTurn(sessionId, text, opts);
    } catch (err) {
      // Falló antes de lanzar el CLI (cuenta o sesión borradas mientras esperaba en cola...): quien espera el fin igual se entera.
      const known = this.repo.getSession(sessionId);
      this.emit('turn:end', {
        sessionId,
        outcome: 'error' as TurnOutcome,
        text: err instanceof Error ? err.message : String(err),
        accountId: known?.accountId ?? '',
        model: known?.model ?? null,
      });
      throw err;
    }
    const { session, workspace, account, model, cliSessionId, context, userMessage } = prepared;

    this.beginAccountTurn(account.id);
    const liveIds: string[] = [];
    const controller = new AbortController();
    this.running.set(session.id, controller);
    let finalStatus: AgentProfile['status'] = 'ready';
    let finalError: string | null = null;
    let outcome: TurnOutcome = 'error';
    let outcomeText = '';
    // Solo las sesiones principales reciben el MCP; la hija no puede abrir otras (sin nietas).
    const mcp = this.opts.mcp;
    const mcpUrl = mcp && !session.parentSessionId && account.provider !== 'opencode' ? mcp.url() : null;
    const mcpToken = mcp && mcpUrl ? mcp.tokens.issue({ sessionId: session.id, accountId: account.id }) : null;
    try {
      const endpoint = this.endpointFor(account);
      const startedAt = Date.now();
      const res = await this.adapters.get(account.provider).run({
        agent: { ...account, model, baseUrl: endpoint.baseUrl },
        prompt: buildPrompt({ context: [opts.extraContext, context].filter(Boolean).join('\n\n'), userMessage: text }),
        cwd: workspace.path,
        externalSessionId: cliSessionId,
        apiKey: endpoint.apiKey,
        permissionMode: session.permissionMode,
        extraDirs: workspace.extraDirs,
        grant,
        signal: controller.signal,
        ...(mcpToken && mcpUrl ? { mcp: { name: 'legion' as const, url: mcpUrl, token: mcpToken } } : {}),
        onPermissionRequest: (request) => this.askLive(session.id, account, model, request, liveIds),
      });

      if (res.externalSessionId && res.externalSessionId !== cliSessionId) {
        this.repo.setCliSessionId(session.id, account.id, res.externalSessionId);
      }

      let replyMessage!: Message;
      // Lo que vio el proxy de cuentas (servicio saturado, FreeLLMAPI sin proveedor...): más preciso que el texto del CLI.
      const endpointError = account.baseUrl ? (this.opts.takeEndpointError?.(account.id, startedAt) ?? null) : null;
      const rejected = liveIds
        .map((id) => this.repo.getMessage(id)?.approval)
        .filter((a) => a?.status === 'rejected')
        .flatMap((a) => a!.details);
      if (controller.signal.aborted) {
        outcome = 'detenida';
        outcomeText = res.text;
        if (res.text.trim()) {
          const partial = this.repo.createMessage({ sessionId: session.id, role: 'assistant', accountId: account.id, model, content: res.text });
          this.emitWs({ type: 'message:created', message: partial });
        }
        replyMessage = this.repo.createMessage({
          sessionId: session.id,
          role: 'system',
          accountId: account.id,
          model,
          content: `Detuviste el turno de ${account.name}.`,
        });
      } else if (endpointError && (res.rateLimited || (res.exitCode !== 0 && !res.text))) {
        finalStatus = 'error';
        finalError = endpointError;
        outcome = 'error';
        outcomeText = endpointError;
        replyMessage = this.repo.createMessage({
          sessionId: session.id,
          role: 'system',
          accountId: account.id,
          model,
          content: endpointError,
        });
      } else if (res.rateLimited) {
        finalStatus = 'rate_limited';
        finalError = res.errorMessage ?? 'Rate limit';
        outcome = 'limite';
        outcomeText = finalError;
        replyMessage = this.repo.createMessage({
          sessionId: session.id,
          role: 'system',
          accountId: account.id,
          model,
          content: `${account.name} alcanzó su límite de uso. Elegí otra cuenta y seguí: recibe la conversación.`,
        });
        const limited = this.repo.getAgent(account.id);
        if (limited) {
          this.emitWs({
            type: 'agent:rate_limited',
            agent: { ...limited, status: 'rate_limited', lastError: finalError },
            reason: finalError,
          });
        }
      } else if (res.exitCode !== 0 && !res.text) {
        finalStatus = 'error';
        finalError = res.errorMessage ?? 'Error de ejecución';
        outcome = 'error';
        outcomeText = finalError;
        replyMessage = this.repo.createMessage({
          sessionId: session.id,
          role: 'system',
          accountId: account.id,
          model,
          content: `Error en ${account.name}: ${finalError}`,
        });
      } else {
        const denied = res.deniedActions ?? [];
        outcome = 'terminada';
        outcomeText = res.text;
        if (res.text.trim()) {
          replyMessage = this.repo.createMessage({
            sessionId: session.id,
            role: 'assistant',
            accountId: account.id,
            model,
            content: res.text,
          });
        }
        if (denied.length > 0 && session.permissionMode !== 'plan') {
          // El CLI necesitaba permiso y sin pantalla no pudo preguntar: la pregunta la hace Legion.
          outcome = 'esperando';
          if (res.text.trim()) this.emitWs({ type: 'message:created', message: replyMessage! });
          const details = res.deniedDetails?.length ? res.deniedDetails : denied;
          replyMessage = this.repo.createMessage({
            sessionId: session.id,
            role: 'system',
            accountId: account.id,
            model,
            content: `${account.name} pide permiso para: ${details.join(', ')}.`,
            approval: { actions: denied, details, status: 'pending' },
          });
        } else if (endpointError) {
          // El servicio cortó el turno (sin cuota, clave rechazada…): se muestra el motivo, haya texto o no.
          if (res.text.trim()) this.emitWs({ type: 'message:created', message: replyMessage! });
          finalError = endpointError;
          outcome = 'error';
          outcomeText = endpointError;
          replyMessage = this.repo.createMessage({
            sessionId: session.id,
            role: 'system',
            accountId: account.id,
            model,
            content: endpointError,
          });
        } else if (!res.text.trim()) {
          replyMessage = this.repo.createMessage({
            sessionId: session.id,
            role: 'system',
            accountId: account.id,
            model,
            content:
              denied.length > 0
                ? `${account.name} no pudo usar ${denied.join(', ')} porque la sesión está en "${PERMISSION_LABELS.plan}". ` +
                  `Pasá la sesión a "${PERMISSION_LABELS.auto}" y reenviá el mensaje.`
                : rejected.length > 0
                  ? `Rechazaste ${rejected.join(', ')} y ${account.name} terminó el turno sin responder. Decile cómo seguir.`
                  : `${account.name} terminó sin texto de respuesta. Pedile que resuma lo que hizo.`,
          });
        }
      }
      this.emitWs({ type: 'message:created', message: replyMessage });
      return { userMessage, replyMessage };
    } catch (err) {
      finalStatus = 'error';
      finalError = err instanceof Error ? err.message : String(err);
      // Algunos adapters rechazan al cortarles el proceso: si el usuario lo detuvo, el turno quedó detenido.
      outcome = controller.signal.aborted ? 'detenida' : 'error';
      outcomeText = finalError;
      throw err;
    } finally {
      if (mcp && mcpToken) mcp.tokens.revoke(mcpToken);
      if (this.running.get(session.id) === controller) this.running.delete(session.id);
      this.expireLive(liveIds);
      this.endAccountTurn(account.id, finalStatus, finalError);
      this.emit('turn:end', { sessionId: session.id, outcome, text: outcomeText, accountId: account.id, model });
    }
  }

  /** El CLI pausó el turno para preguntar: se muestra en la sesión y se espera la respuesta del usuario. */
  private askLive(
    sessionId: string,
    account: AgentProfile,
    model: string | null,
    request: LivePermissionRequest,
    liveIds: string[]
  ): Promise<LivePermissionDecision> {
    const content =
      request.kind === 'plan'
        ? `${account.name} terminó el plan y pide aprobación para ejecutarlo.`
        : request.kind === 'question'
          ? `${account.name} pregunta:`
          : `${account.name} pide permiso para: ${request.details.join(', ').replace(/[.\s]+$/, '')}.`;
    const message = this.repo.createMessage({
      sessionId,
      role: 'system',
      accountId: account.id,
      model,
      content,
      approval: {
        actions: [request.toolName],
        details: request.details,
        status: 'pending',
        live: true,
        kind: request.kind,
        ...(request.plan !== undefined ? { plan: request.plan } : {}),
        ...(request.questions ? { questions: request.questions } : {}),
      },
    });
    liveIds.push(message.id);
    const answer = new Promise<LivePermissionDecision>((resolve) => this.livePending.set(message.id, resolve));
    this.emitWs({ type: 'message:created', message });
    return answer;
  }

  /** Al terminar el turno, los pedidos sin responder ya no tienen quién los espere. */
  private expireLive(ids: string[]): void {
    for (const id of ids) {
      if (!this.livePending.delete(id)) continue;
      const message = this.repo.setApprovalStatus(id, 'expired');
      if (message) this.emitWs({ type: 'message:updated', message });
    }
  }

  private beginAccountTurn(accountId: string): void {
    this.accountBusy.set(accountId, (this.accountBusy.get(accountId) ?? 0) + 1);
    this.setAgentStatus(accountId, 'working', null);
  }

  private endAccountTurn(accountId: string, status: AgentProfile['status'], lastError: string | null): void {
    const remaining = Math.max(0, (this.accountBusy.get(accountId) ?? 1) - 1);
    if (remaining === 0) this.accountBusy.delete(accountId);
    else this.accountBusy.set(accountId, remaining);
    // Un error o límite siempre se refleja; `ready` solo cuando ninguna otra sesión usa la cuenta.
    if (status !== 'ready' || remaining === 0) this.setAgentStatus(accountId, status, lastError);
  }
}

/** Etiqueta de cada mensaje en el contexto que recibe otra cuenta (usuario, cuenta · modelo, Legion...). */
export function messageLabeler(accounts: AgentProfile[]): (m: Message) => string {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return (m) => {
    if (m.origin === 'child_report') return 'Legion';
    if (m.origin === 'parent_task') return 'tarea delegada';
    if (m.role === 'user') return 'usuario';
    const name = m.accountId ? (byId.get(m.accountId)?.name ?? m.accountId) : 'asistente';
    return m.model ? `${name} · ${m.model}` : name;
  };
}

/**
 * Git o carpeta suelta, también para subcarpetas de un repositorio. Devuelve null si git no se pudo ejecutar
 * (así no se pisa lo que ya estaba guardado).
 */
function detectGit(path: string): { mode: WorkspaceMode; branch: string } | null {
  const run = (args: string[]) => spawnSync('git', args, { cwd: path, encoding: 'utf8', windowsHide: true });
  const inside = run(['rev-parse', '--is-inside-work-tree']);
  if (inside.error) return null;
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') return { mode: 'folder', branch: 'main' };
  // symbolic-ref funciona también en un repo sin commits; con HEAD suelto no hay rama.
  const branch = run(['symbolic-ref', '--short', '-q', 'HEAD']).stdout?.trim();
  return { mode: 'git', branch: branch || 'main' };
}
