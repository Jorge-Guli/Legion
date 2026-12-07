import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  DEFAULT_AGENT_PRESETS,
  type AgentProfile,
  type ChatSession,
  type CliCommand,
  type Message,
  type PermissionMode,
  type Workspace,
  type WorkspaceMode,
  type WsEvent,
} from '@legion/shared';
import type { AdapterRegistry } from '../adapters/registry.js';
import type { LegionRepository } from '../db/repositories.js';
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
}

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
    const freePoolBaseUrl = this.opts.apiBaseUrl ? `${this.opts.apiBaseUrl.replace(/\/+$/, '')}/v1` : null;
    return DEFAULT_AGENT_PRESETS.map((preset) =>
      this.repo.createAgent({
        id: preset.id,
        name: preset.name,
        provider: preset.provider,
        model: preset.model,
        configDir: preset.defaultConfigDirSuffix ? join(homeDir, preset.defaultConfigDirSuffix) : null,
        baseUrl:
          preset.id === 'legion-free-pool'
            ? (freePoolBaseUrl ?? preset.defaultBaseUrl ?? null)
            : (preset.defaultBaseUrl ?? null),
        endpointPreset: preset.endpointPreset ?? null,
      })
    );
  }

  createWorkspace(input: { path: string; name?: string; mode?: WorkspaceMode }): Workspace {
    const absPath = resolve(input.path);
    if (!existsSync(absPath)) mkdirSync(absPath, { recursive: true });
    const existing = this.repo.getWorkspaceByPath(absPath);
    if (existing) return existing;

    const isGit = existsSync(join(absPath, '.git'));
    const branch = isGit
      ? spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: absPath, encoding: 'utf8', windowsHide: true })
          .stdout?.trim()
      : '';
    return this.repo.createWorkspace({
      name: input.name || basename(absPath),
      path: absPath,
      mode: isGit ? 'git' : 'folder',
      defaultBranch: branch && branch !== 'HEAD' ? branch : 'main',
    });
  }

  /** Sesiones del proyecto; si no hay ninguna, crea la primera. */
  listSessions(workspaceId: string): ChatSession[] {
    const sessions = this.repo.listSessions(workspaceId);
    if (sessions.length > 0) return sessions;
    return [this.repo.createSession({ workspaceId })];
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
    const deleted = this.repo.deleteSession(id);
    if (deleted) this.emitWs({ type: 'session:deleted', sessionId: id, workspaceId: session.workspaceId });
    return deleted;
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

  private async runTurn(sessionId: string, text: string): Promise<{ userMessage: Message; replyMessage: Message }> {
    // Leer la sesión al momento del turno: la cuenta/modelo pueden haber cambiado mientras esperaba en cola.
    const session = this.repo.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const workspace = this.repo.getWorkspace(session.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${session.workspaceId}`);
    const account = session.accountId ? this.repo.getAgent(session.accountId) : null;
    if (!account) throw new Error('Elegí una cuenta para esta sesión.');
    const model = session.model || account.model;

    const cliSessionId = this.repo.getCliSessionId(session.id, account.id);
    const accounts = new Map(this.repo.listAgents().map((a) => [a.id, a]));
    // El contexto se arma ANTES de registrar el mensaje actual para no duplicarlo.
    const context = buildSessionContext({
      messages: this.repo.listMessages(session.id),
      accountId: account.id,
      hasSession: Boolean(cliSessionId),
      labelOf: (m) => {
        if (m.role === 'user') return 'usuario';
        const name = m.accountId ? (accounts.get(m.accountId)?.name ?? m.accountId) : 'asistente';
        return m.model ? `${name} · ${m.model}` : name;
      },
    });

    const userMessage = this.repo.createMessage({
      sessionId: session.id,
      role: 'user',
      content: text,
      accountId: account.id,
      model,
    });
    this.emitWs({ type: 'message:created', message: userMessage });

    this.beginAccountTurn(account.id);
    let finalStatus: AgentProfile['status'] = 'ready';
    let finalError: string | null = null;
    try {
      const res = await this.adapters.get(account.provider).run({
        agent: { ...account, model },
        prompt: buildPrompt({ context, userMessage: text }),
        cwd: workspace.path,
        externalSessionId: cliSessionId,
        apiKey: this.repo.getAgentApiKey(account.id),
        permissionMode: session.permissionMode,
        extraDirs: workspace.extraDirs,
      });

      if (res.externalSessionId && res.externalSessionId !== cliSessionId) {
        this.repo.setCliSessionId(session.id, account.id, res.externalSessionId);
      }

      let replyMessage: Message;
      if (res.rateLimited) {
        finalStatus = 'rate_limited';
        finalError = res.errorMessage ?? 'Rate limit';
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
        replyMessage = this.repo.createMessage({
          sessionId: session.id,
          role: 'system',
          accountId: account.id,
          model,
          content: `Error en ${account.name}: ${finalError}`,
        });
      } else if (!res.text.trim()) {
        // El CLI terminó sin texto: explicarlo en vez de mostrar una respuesta vacía o el JSON crudo.
        const denied = res.deniedActions ?? [];
        const mode = PERMISSION_LABELS[session.permissionMode];
        const fix =
          session.permissionMode === 'plan'
            ? `Para que pueda hacerlo, pasá la sesión a "${PERMISSION_LABELS.auto}" y reenviá el mensaje.`
            : session.permissionMode === 'auto'
              ? `Tu cuenta o tu CLI no permite el modo automático. Pasá la sesión a "${PERMISSION_LABELS.bypass}" y reenviá el mensaje.`
              : 'Si tocaba una carpeta fuera del proyecto, sumala en "Carpetas extra" y reenviá el mensaje.';
        replyMessage = this.repo.createMessage({
          sessionId: session.id,
          role: 'system',
          accountId: account.id,
          model,
          content:
            denied.length > 0
              ? `${account.name} terminó sin respuesta: el CLI bloqueó ${denied.join(', ')} por permisos (sesión en "${mode}"). ${fix}`
              : `${account.name} terminó sin texto de respuesta. Pedile que resuma lo que hizo.`,
        });
      } else {
        replyMessage = this.repo.createMessage({
          sessionId: session.id,
          role: 'assistant',
          accountId: account.id,
          model,
          content: res.text,
        });
      }
      this.emitWs({ type: 'message:created', message: replyMessage });
      return { userMessage, replyMessage };
    } catch (err) {
      finalStatus = 'error';
      finalError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.endAccountTurn(account.id, finalStatus, finalError);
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
