import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  DEFAULT_AGENT_PRESETS,
  type AgentProfile,
  type FileLock,
  type HandoffPacket,
  type Message,
  type Thread,
  type Specialist,
  type Task,
  type Workspace,
  type WorkspaceMode,
  type WorktreeDiff,
  type WsEvent,
} from '@legion/shared';
import type { AdapterRegistry } from '../adapters/registry.js';
import type { LegionRepository } from '../db/repositories.js';
import type { SpecialistRepository } from '../db/specialist-repository.js';
import type { FileLockService, LockResult } from './file-lock-service.js';
import type { HandoffEngine } from './handoff-engine.js';
import { resolveRunPolicy } from '../adapters/types.js';
import { buildMcpEndpointUrl, generateAgentMcpConfig } from './mcp-config-gen.js';
import { buildAgentPrompt, buildSpecialistPrompt, buildThreadContext } from './prompt-builder.js';
import type { WorkspaceManager } from './workspace-manager.js';

export interface OrchestratorOptions {
  dataDir: string;
  mcpUrl: string;
  apiBaseUrl?: string;
}

export class TeamOrchestrator extends EventEmitter {
  private pendingHandoffBriefing = new Map<string, string>();
  private pendingSpecialistBriefing = new Map<string, string>();
  /** Cola por (proyecto, agente): un agente atiende un mensaje a la vez; agentes distintos corren en paralelo. */
  private readonly agentChains = new Map<string, Promise<unknown>>();
  /** Turnos en curso por cuenta, para no marcar `ready` una cuenta que otro agente sigue usando. */
  private readonly accountBusy = new Map<string, number>();

  constructor(
    private readonly repo: LegionRepository,
    private readonly adapters: AdapterRegistry,
    private readonly workspaceManager: WorkspaceManager,
    private readonly fileLocks: FileLockService,
    private readonly handoffEngine: HandoffEngine,
    private readonly opts: OrchestratorOptions,
    public readonly specialistRepo?: SpecialistRepository
  ) {
    super();
  }

  emitWs(event: WsEvent): void {
    this.emit('ws', event);
  }

  seedDefaultAgentsIfEmpty(): AgentProfile[] {
    const existing = this.repo.listAgents();
    if (existing.length > 0) return existing;

    const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
    const freePoolBaseUrl = this.opts.apiBaseUrl
      ? `${this.opts.apiBaseUrl.replace(/\/+$/, '')}/v1`
      : null;

    return DEFAULT_AGENT_PRESETS.map((preset) =>
      this.repo.createAgent({
        id: preset.id,
        name: preset.name,
        provider: preset.provider,
        model: preset.model,
        configDir: preset.defaultConfigDirSuffix ? join(homeDir, preset.defaultConfigDirSuffix) : null,
        baseUrl:
          preset.id === 'legion-free-pool'
            ? freePoolBaseUrl ?? preset.defaultBaseUrl ?? null
            : preset.defaultBaseUrl ?? null,
        endpointPreset: preset.endpointPreset ?? null,
        role: preset.role,
      })
    );
  }

  /** Crea un agente genérico (sin instrucciones) para cada cuenta que todavía no tiene ninguno. */
  ensureAgentPerAccount(): Specialist[] {
    if (!this.specialistRepo) return [];
    const created: Specialist[] = [];
    for (const account of this.repo.listAgents()) {
      const agent = this.ensureAgentForAccount(account);
      if (agent) created.push(agent);
    }
    return created;
  }

  /** Devuelve el agente nuevo si la cuenta no tenía ninguno; null si ya había uno. */
  ensureAgentForAccount(account: AgentProfile): Specialist | null {
    if (!this.specialistRepo) return null;
    if (this.specialistRepo.list().some((sp) => sp.accountId === account.id)) return null;
    return this.specialistRepo.create({
      slug: `cuenta-${account.id.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}`.slice(0, 48),
      name: account.name,
      description: `Agente de la cuenta ${account.name}`,
      systemPrompt: '',
      accountId: account.id,
      permissionMode: 'acceptEdits',
      useWorktree: false,
      workspaceId: null,
    });
  }

  listSpecialists(): Specialist[] {
    return this.specialistRepo ? this.specialistRepo.list() : [];
  }

  createWorkspace(input: { path: string; name?: string; mode?: WorkspaceMode }): Workspace {
    const absPath = resolve(input.path);
    if (!existsSync(absPath)) {
      mkdirSync(absPath, { recursive: true });
    }
    const existing = this.repo.getWorkspaceByPath(absPath);
    if (existing) return existing;

    let mode = input.mode ?? this.workspaceManager.detectMode(absPath);
    if (input.mode === 'git' && this.workspaceManager.detectMode(absPath) !== 'git') {
      this.workspaceManager.initGitRepo(absPath);
      mode = 'git';
    }
    const defaultBranch = mode === 'git' ? this.workspaceManager.detectDefaultBranch(absPath) : 'main';
    if (mode === 'git') {
      this.workspaceManager.prepareGitRepo(absPath);
    }

    return this.repo.createWorkspace({
      name: input.name || basename(absPath),
      path: absPath,
      mode,
      defaultBranch,
    });
  }

  setAgentStatus(agentId: string, status: AgentProfile['status'], lastError: string | null = null): AgentProfile | null {
    const updated = this.repo.updateAgent(agentId, { status, lastError });
    if (updated) {
      this.emitWs({ type: 'agent:status', agent: updated });
    }
    return updated;
  }

  async sendHumanMessage(
    workspaceId: string,
    text: string,
    agentRef?: string | null,
    threadId?: string | null
  ): Promise<{ userMessage: Message; replyMessage: Message }> {
    const workspace = this.repo.getWorkspace(workspaceId);
    if (!workspace) {
      throw new Error(`Workspace not found: ${workspaceId}`);
    }

    if (this.specialistRepo && (agentRef || this.pickDefaultAgent(workspace.id))) {
      return this.chatWithAgent(workspace.id, text, agentRef, threadId);
    }

    const architect = this.repo.getActiveArchitect();
    if (!architect) {
      throw new Error('No hay ningún agente con rol Arquitecto activo. Asigná uno desde el roster.');
    }

    const userMessage = this.repo.createMessage({
      workspaceId,
      fromId: 'human',
      toId: architect.id,
      type: 'chat',
      content: text,
    });
    this.emitWs({ type: 'message:created', message: userMessage });

    this.setAgentStatus(architect.id, 'working', null);

    try {
      const session = this.repo.getSession(workspaceId, architect.id);
      const mcpConfigPath = generateAgentMcpConfig({
        dataDir: this.opts.dataDir,
        workspaceId,
        agentId: architect.id,
        mcpUrl: this.opts.mcpUrl,
      });

      const briefingKey = `${workspaceId}:${architect.id}`;
      const pendingBriefing = this.pendingHandoffBriefing.get(briefingKey);
      const rosterSummary = this.formatRosterForArchitect(workspaceId, architect.id);
      const promptParts = [
        pendingBriefing ? `${pendingBriefing}\n\n---\n` : '',
        `[CONTEXTO LEGION] Rol: Arquitecto en "${workspace.name}" (${workspace.mode}).\n${rosterSummary}`,
        `[MENSAJE DEL USUARIO]\n${text}`,
      ].filter(Boolean);

      const adapter = this.adapters.get(architect.provider);
      const res = await adapter.run({
        agent: architect,
        prompt: promptParts.join('\n\n'),
        cwd: workspace.path,
        externalSessionId: session?.externalSessionId ?? null,
        mcpConfigPath,
        mcpUrl: buildMcpEndpointUrl({
          mcpUrl: this.opts.mcpUrl,
          workspaceId,
          agentId: architect.id,
        }),
        apiKey: this.repo.getAgentApiKey(architect.id),
        ...resolveRunPolicy(architect.provider, true, 'plan'),
      });

      if (pendingBriefing) {
        this.pendingHandoffBriefing.delete(briefingKey);
      }

      if (res.externalSessionId) {
        this.repo.upsertSession({
          workspaceId,
          agentId: architect.id,
          externalSessionId: res.externalSessionId,
          worktreePath: workspace.path,
          branchName: workspace.defaultBranch,
        });
      }

      if (res.rateLimited) {
        const limitedAgent = this.setAgentStatus(architect.id, 'rate_limited', res.errorMessage ?? 'Rate limit');
        if (limitedAgent) {
          this.emitWs({
            type: 'agent:rate_limited',
            agent: limitedAgent,
            reason: res.errorMessage ?? 'Límite de cuota alcanzado',
          });
        }
        const sysMsg = this.repo.createMessage({
          workspaceId,
          fromId: 'system',
          toId: 'human',
          type: 'system',
          content: `${architect.name} alcanzó su límite de uso. Usá "Hacer Arquitecto" en otra cuenta para continuar sin perder las sesiones de los Devs.`,
        });
        this.emitWs({ type: 'message:created', message: sysMsg });
        return { userMessage, replyMessage: sysMsg };
      }

      if (res.exitCode !== 0 && !res.text) {
        this.setAgentStatus(architect.id, 'error', res.errorMessage ?? 'Error de ejecución');
        const errMsg = this.repo.createMessage({
          workspaceId,
          fromId: architect.id,
          toId: 'human',
          type: 'system',
          content: `Error en ${architect.name}: ${res.errorMessage ?? 'Sin respuesta'}`,
        });
        this.emitWs({ type: 'message:created', message: errMsg });
        return { userMessage, replyMessage: errMsg };
      }

      this.setAgentStatus(architect.id, 'ready', null);
      const replyMessage = this.repo.createMessage({
        workspaceId,
        fromId: architect.id,
        toId: 'human',
        type: 'chat',
        content: res.text || '(sin contenido)',
      });
      this.emitWs({ type: 'message:created', message: replyMessage });
      return { userMessage, replyMessage };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setAgentStatus(architect.id, 'error', msg);
      throw err;
    }
  }

  async dispatchDev(input: {
    workspaceId: string;
    agentId: string;
    prompt: string;
    taskTitle?: string;
    fromAgentId?: string;
  }): Promise<{ message: Message; externalSessionId: string | null; worktreePath: string; branchName: string | null }> {
    const workspace = this.repo.getWorkspace(input.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${input.workspaceId}`);

    const dev = this.repo.getAgent(input.agentId);
    if (!dev) throw new Error(`Dev agent not found: ${input.agentId}`);

    const fromId = input.fromAgentId || this.repo.getActiveArchitect()?.id || 'human';

    let task: Task | null = null;
    if (input.taskTitle) {
      task = this.repo.createTask({
        workspaceId: workspace.id,
        title: input.taskTitle,
        description: input.prompt,
        assignedAgentId: dev.id,
        status: 'in_progress',
      });
      this.emitWs({ type: 'task:updated', task });
    }

    const dispatchMsg = this.repo.createMessage({
      workspaceId: workspace.id,
      fromId,
      toId: dev.id,
      type: 'task',
      content: input.prompt,
    });
    this.emitWs({ type: 'message:created', message: dispatchMsg });

    const existingSession = this.repo.getSession(workspace.id, dev.id);
    const { workingDir, branchName } = this.workspaceManager.ensureWorktree(workspace, dev.id);

    this.repo.upsertSession({
      workspaceId: workspace.id,
      agentId: dev.id,
      worktreePath: workingDir,
      branchName,
    });

    this.setAgentStatus(dev.id, 'working', null);

    try {
      const mcpConfigPath = generateAgentMcpConfig({
        dataDir: this.opts.dataDir,
        workspaceId: workspace.id,
        agentId: dev.id,
        mcpUrl: this.opts.mcpUrl,
      });

      const adapter = this.adapters.get(dev.provider);
      const res = await adapter.run({
        agent: dev,
        prompt: input.prompt,
        cwd: workingDir,
        externalSessionId: existingSession?.externalSessionId ?? null,
        mcpConfigPath,
        mcpUrl: buildMcpEndpointUrl({
          mcpUrl: this.opts.mcpUrl,
          workspaceId: workspace.id,
          agentId: dev.id,
        }),
        apiKey: this.repo.getAgentApiKey(dev.id),
        permissionMode: 'acceptEdits',
      });

      const nextSessionId = res.externalSessionId ?? existingSession?.externalSessionId ?? null;
      this.repo.upsertSession({
        workspaceId: workspace.id,
        agentId: dev.id,
        externalSessionId: nextSessionId,
        worktreePath: workingDir,
        branchName,
      });

      if (res.rateLimited) {
        const limited = this.setAgentStatus(dev.id, 'rate_limited', res.errorMessage ?? 'Rate limit');
        if (limited) {
          this.emitWs({ type: 'agent:rate_limited', agent: limited, reason: res.errorMessage ?? 'Rate limit' });
        }
      } else if (res.exitCode !== 0 && !res.text) {
        this.setAgentStatus(dev.id, 'error', res.errorMessage ?? 'Dev failed');
      } else {
        this.setAgentStatus(dev.id, 'ready', null);
      }

      if (task) {
        const updatedTask = this.repo.updateTask(task.id, {
          status: res.exitCode === 0 && !res.rateLimited ? 'review' : 'in_progress',
        });
        if (updatedTask) this.emitWs({ type: 'task:updated', task: updatedTask });
      }

      const replyMsg = this.repo.createMessage({
        workspaceId: workspace.id,
        fromId: dev.id,
        toId: fromId,
        type: 'reply',
        content: res.text || res.errorMessage || '(sin respuesta)',
        metadataJson: JSON.stringify({
          externalSessionId: nextSessionId,
          worktreePath: workingDir,
          branchName,
          exitCode: res.exitCode,
          rateLimited: res.rateLimited,
        }),
      });
      this.emitWs({ type: 'message:created', message: replyMsg });
      this.emitWs({ type: 'diff:updated', workspaceId: workspace.id, agentId: dev.id });

      return {
        message: replyMsg,
        externalSessionId: nextSessionId,
        worktreePath: workingDir,
        branchName,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setAgentStatus(dev.id, 'error', msg);
      throw err;
    }
  }

  async triggerHandoff(input: {
    workspaceId: string;
    toAgentId: string;
    reason?: string;
    injectBriefing?: boolean;
    markFromRateLimited?: boolean;
  }): Promise<{ packet: HandoffPacket; message: Message; briefingAck: string | null }> {
    const { packet, message } = this.handoffEngine.executeHandoff({
      workspaceId: input.workspaceId,
      toAgentId: input.toAgentId,
      reason: input.reason,
      markFromRateLimited: input.markFromRateLimited,
    });

    const targetAgent = this.repo.getAgent(input.toAgentId);
    if (targetAgent) {
      this.emitWs({ type: 'agent:status', agent: targetAgent });
    }
    this.emitWs({ type: 'handoff:completed', packet, message });
    this.emitWs({ type: 'message:created', message });

    const briefing = this.handoffEngine.formatBriefingPrompt(packet);
    let briefingAck: string | null = null;

    if (input.injectBriefing) {
      const workspace = this.repo.getWorkspace(input.workspaceId)!;
      const newArch = this.repo.getAgent(input.toAgentId)!;
      const session = this.repo.getSession(input.workspaceId, newArch.id);
      const res = await this.adapters.get(newArch.provider).run({
        agent: newArch,
        prompt: briefing,
        cwd: workspace.path,
        externalSessionId: session?.externalSessionId ?? null,
        mcpUrl: buildMcpEndpointUrl({
          mcpUrl: this.opts.mcpUrl,
          workspaceId: workspace.id,
          agentId: newArch.id,
        }),
        apiKey: this.repo.getAgentApiKey(newArch.id),
        ...resolveRunPolicy(newArch.provider, true, 'plan'),
      });
      if (res.externalSessionId) {
        this.repo.upsertSession({
          workspaceId: workspace.id,
          agentId: newArch.id,
          externalSessionId: res.externalSessionId,
          worktreePath: workspace.path,
          branchName: workspace.defaultBranch,
        });
      }
      briefingAck = res.text || null;
      if (briefingAck) {
        const ackMsg = this.repo.createMessage({
          workspaceId: workspace.id,
          fromId: newArch.id,
          toId: 'human',
          type: 'chat',
          content: briefingAck,
        });
        this.emitWs({ type: 'message:created', message: ackMsg });
      }
    } else {
      // Queue briefing so next human turn automatically carries full team/dev session state
      this.pendingHandoffBriefing.set(`${input.workspaceId}:${input.toAgentId}`, briefing);
    }

    return { packet, message, briefingAck };
  }

  sendTeamMail(input: { workspaceId: string; fromId: string; toId: string; content: string }): Message {
    const msg = this.repo.createMessage({
      workspaceId: input.workspaceId,
      fromId: input.fromId,
      toId: input.toId,
      type: 'reply',
      content: input.content,
    });
    this.emitWs({ type: 'message:created', message: msg });
    return msg;
  }

  acquireFileLock(input: {
    workspaceId: string;
    filePath: string;
    agentId: string;
    reason?: string;
    ttlMinutes?: number;
  }): LockResult {
    const res = this.fileLocks.acquireLock(input);
    this.emitWs({
      type: 'lock:updated',
      workspaceId: input.workspaceId,
      locks: this.fileLocks.listLocks(input.workspaceId),
    });
    return res;
  }

  releaseFileLock(workspaceId: string, filePath: string, agentId?: string): boolean {
    const ok = this.fileLocks.releaseLock(workspaceId, filePath, agentId);
    this.emitWs({
      type: 'lock:updated',
      workspaceId,
      locks: this.fileLocks.listLocks(workspaceId),
    });
    return ok;
  }

  /** Agente por defecto de un proyecto: los propios del proyecto primero, luego los globales. */
  private pickDefaultAgent(workspaceId: string): Specialist | null {
    const enabled = (this.specialistRepo?.list() ?? []).filter(
      (sp) => sp.enabled && (sp.workspaceId === null || sp.workspaceId === workspaceId)
    );
    return enabled.find((sp) => sp.workspaceId === workspaceId) ?? enabled[0] ?? null;
  }

  private enqueueAgentTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.agentChains.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    this.agentChains.set(key, next);
    const cleanup = () => {
      if (this.agentChains.get(key) === next) this.agentChains.delete(key);
    };
    next.then(cleanup, cleanup);
    return next;
  }

  private beginAccountTurn(accountId: string): void {
    this.accountBusy.set(accountId, (this.accountBusy.get(accountId) ?? 0) + 1);
    this.setAgentStatus(accountId, 'working', null);
  }

  private endAccountTurn(accountId: string, status: AgentProfile['status'], lastError: string | null): void {
    const remaining = Math.max(0, (this.accountBusy.get(accountId) ?? 1) - 1);
    if (remaining === 0) this.accountBusy.delete(accountId);
    else this.accountBusy.set(accountId, remaining);
    // Un error o límite siempre se refleja; `ready` solo cuando nadie más usa la cuenta.
    if (status !== 'ready' || remaining === 0) this.setAgentStatus(accountId, status, lastError);
  }

  /**
   * Mensaje del usuario a un agente del proyecto. El hilo es del proyecto: el agente recibe lo que
   * no vio (mensajes del usuario y de otros agentes), así se puede seguir con otra cuenta sin copiar y pegar.
   */
  async chatWithAgent(
    workspaceId: string,
    text: string,
    agentRef?: string | null,
    threadId?: string | null
  ): Promise<{ userMessage: Message; replyMessage: Message }> {
    const workspace = this.repo.getWorkspace(workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`);
    const thread = threadId ? this.repo.getThread(threadId) : this.repo.ensureDefaultThread(workspace.id);
    if (!thread || thread.workspaceId !== workspace.id) throw new Error(`Thread not found: ${threadId}`);
    if (!this.specialistRepo) throw new Error('SpecialistRepository is not initialized.');

    const specialist = agentRef
      ? (this.specialistRepo.get(agentRef) ?? this.specialistRepo.getBySlug(agentRef))
      : this.pickDefaultAgent(workspace.id);
    if (!specialist) throw new Error('Agent not found: creá un agente o conectá una cuenta.');
    if (!specialist.enabled) throw new Error(`Agent is disabled: ${specialist.name}`);
    if (specialist.workspaceId && specialist.workspaceId !== workspace.id) {
      throw new Error(`Agent not found en este proyecto: ${specialist.name}`);
    }

    return this.enqueueAgentTurn(`${thread.id}:${specialist.id}`, () =>
      this.runAgentTurn(workspace, thread, specialist, text)
    );
  }

  private async runAgentTurn(
    workspace: Workspace,
    thread: Thread,
    specialist: Specialist,
    text: string
  ): Promise<{ userMessage: Message; replyMessage: Message }> {
    const account = this.repo.getAgent(specialist.accountId);
    if (!account) {
      throw new Error(`Account not found for agent ${specialist.name}: ${specialist.accountId}`);
    }

    const session = this.repo.getThreadSession(thread.id, specialist.id);
    const isDefaultThread = this.repo.ensureDefaultThread(workspace.id).id === thread.id;
    const labelOf = (fromId: string): string => {
      if (fromId === 'human') return 'usuario';
      const sp = this.specialistRepo!.getBySlug(fromId);
      return sp ? `agente ${sp.name}` : fromId;
    };
    // El contexto se arma ANTES de registrar el mensaje actual para no duplicarlo.
    const threadContext = buildThreadContext({
      thread: this.repo.listMessages(workspace.id, { threadId: thread.id, limit: 2000 }),
      agentSlug: specialist.slug,
      hasSession: Boolean(session?.externalSessionId),
      labelOf,
    });

    const userMessage = this.repo.createMessage({
      workspaceId: workspace.id,
      threadId: thread.id,
      fromId: 'human',
      toId: specialist.slug,
      type: 'chat',
      content: text,
    });
    this.emitWs({ type: 'message:created', message: userMessage });

    this.beginAccountTurn(account.id);
    let finalStatus: AgentProfile['status'] = 'ready';
    let finalError: string | null = null;

    try {
      const { workingDir, branchName } = specialist.useWorktree
        ? this.workspaceManager.ensureWorktree(workspace, isDefaultThread ? specialist.slug : `${specialist.slug}-${thread.id.slice(0, 6)}`)
        : { workingDir: workspace.path, branchName: null };

      const briefingKey = `${workspace.id}:${specialist.id}`;
      const pendingBriefing = this.pendingSpecialistBriefing.get(briefingKey) ?? null;
      const prompt = buildAgentPrompt({
        instructions: specialist.systemPrompt,
        threadContext,
        handoffBriefing: pendingBriefing,
        userMessage: text,
      });

      const effectiveAgent = specialist.modelOverride
        ? { ...account, model: specialist.modelOverride }
        : account;

      const res = await this.adapters.get(account.provider).run({
        agent: effectiveAgent,
        prompt,
        cwd: workingDir,
        externalSessionId: session?.externalSessionId ?? null,
        apiKey: this.repo.getAgentApiKey(account.id),
        ...resolveRunPolicy(account.provider, false, specialist.permissionMode),
      });

      if (pendingBriefing) this.pendingSpecialistBriefing.delete(briefingKey);

      this.repo.upsertThreadSession({
        threadId: thread.id,
        specialistId: specialist.id,
        externalSessionId: res.externalSessionId ?? session?.externalSessionId ?? null,
        worktreePath: workingDir,
        branchName,
      });

      if (res.rateLimited) {
        finalStatus = 'rate_limited';
        finalError = res.errorMessage ?? 'Rate limit';
        const limitedAgent = this.repo.getAgent(account.id);
        if (limitedAgent) {
          this.emitWs({
            type: 'agent:rate_limited',
            agent: { ...limitedAgent, status: 'rate_limited', lastError: finalError },
            reason: finalError,
          });
        }
        const sysMsg = this.repo.createMessage({
          workspaceId: workspace.id,
          threadId: thread.id,
          fromId: 'system',
          toId: 'human',
          type: 'system',
          content: `${account.name} (${specialist.name}) alcanzó su límite de uso. Escribile a otro agente: recibirá el hilo del proyecto y sigue donde quedó.`,
        });
        this.emitWs({ type: 'message:created', message: sysMsg });
        return { userMessage, replyMessage: sysMsg };
      }

      if (res.exitCode !== 0 && !res.text) {
        finalStatus = 'error';
        finalError = res.errorMessage ?? 'Error de ejecución';
        const errMsg = this.repo.createMessage({
          workspaceId: workspace.id,
          threadId: thread.id,
          fromId: specialist.slug,
          toId: 'human',
          type: 'system',
          content: `Error en ${specialist.name} (${account.name}): ${finalError}`,
        });
        this.emitWs({ type: 'message:created', message: errMsg });
        return { userMessage, replyMessage: errMsg };
      }

      const replyMessage = this.repo.createMessage({
        workspaceId: workspace.id,
        threadId: thread.id,
        fromId: specialist.slug,
        toId: 'human',
        type: 'chat',
        content: res.text || '(sin contenido)',
        metadataJson: JSON.stringify({
          specialistId: specialist.id,
          accountId: account.id,
          worktreePath: workingDir,
          branchName,
        }),
      });
      this.emitWs({ type: 'message:created', message: replyMessage });
      this.emitWs({ type: 'diff:updated', workspaceId: workspace.id, agentId: specialist.slug });
      return { userMessage, replyMessage };
    } catch (err) {
      finalStatus = 'error';
      finalError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.endAccountTurn(account.id, finalStatus, finalError);
    }
  }

  async delegateTask(input: {
    workspaceId: string;
    specialistSlug: string;
    prompt: string;
    taskTitle?: string;
    fromSlug?: string;
  }): Promise<{
    specialist: Specialist;
    account: AgentProfile;
    message: Message;
    externalSessionId: string | null;
    worktreePath: string;
    branchName: string | null;
  }> {
    if (!this.specialistRepo) {
      throw new Error('SpecialistRepository is not initialized.');
    }

    const workspace = this.repo.getWorkspace(input.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${input.workspaceId}`);

    const specialist = this.specialistRepo.getBySlug(input.specialistSlug);
    if (!specialist) throw new Error(`Specialist not found: @${input.specialistSlug}`);
    if (!specialist.enabled) throw new Error(`Specialist is disabled: @${specialist.slug}`);

    const account = this.repo.getAgent(specialist.accountId);
    if (!account) throw new Error(`Account not found for specialist @${specialist.slug}: ${specialist.accountId}`);

    const fromId = input.fromSlug || this.specialistRepo.getPrimary()?.slug || 'legion';

    let task: Task | null = null;
    if (input.taskTitle) {
      task = this.repo.createTask({
        workspaceId: workspace.id,
        title: input.taskTitle,
        description: input.prompt,
        assignedAgentId: account.id,
        status: 'in_progress',
      });
      this.emitWs({ type: 'task:updated', task });
    }

    const dispatchMsg = this.repo.createMessage({
      workspaceId: workspace.id,
      fromId,
      toId: specialist.slug,
      type: 'task',
      content: input.prompt,
    });
    this.emitWs({ type: 'message:created', message: dispatchMsg });

    const existingSession = this.specialistRepo.getSession(workspace.id, specialist.id);
    const { workingDir, branchName } = specialist.useWorktree
      ? this.workspaceManager.ensureWorktree(workspace, specialist.slug)
      : { workingDir: workspace.path, branchName: null };

    this.specialistRepo.upsertSession({
      workspaceId: workspace.id,
      specialistId: specialist.id,
      worktreePath: workingDir,
      branchName,
    });

    this.setAgentStatus(account.id, 'working', null);

    try {
      const mcpConfigPath = generateAgentMcpConfig({
        dataDir: this.opts.dataDir,
        workspaceId: workspace.id,
        agentId: account.id,
        mcpUrl: this.opts.mcpUrl,
      });

      const briefingKey = `${workspace.id}:${specialist.id}`;
      const pendingBriefing = this.pendingSpecialistBriefing.get(briefingKey);
      const prompt = buildSpecialistPrompt({
        specialist,
        account,
        workspace,
        allSpecialists: this.specialistRepo.list(),
        accounts: this.repo.listAgents(),
        userMessage: input.prompt,
        handoffBriefing: pendingBriefing,
        fromLabel: fromId,
        worktreePath: workingDir,
        branchName,
      });

      const effectiveAgent = specialist.modelOverride
        ? { ...account, model: specialist.modelOverride }
        : account;

      const res = await this.adapters.get(account.provider).run({
        agent: effectiveAgent,
        prompt,
        cwd: workingDir,
        externalSessionId: existingSession?.externalSessionId ?? null,
        mcpConfigPath,
        mcpUrl: buildMcpEndpointUrl({
          mcpUrl: this.opts.mcpUrl,
          workspaceId: workspace.id,
          agentId: account.id,
        }),
        apiKey: this.repo.getAgentApiKey(account.id),
        ...resolveRunPolicy(account.provider, specialist.isPrimary, specialist.permissionMode),
      });

      if (pendingBriefing) {
        this.pendingSpecialistBriefing.delete(briefingKey);
      }

      const nextSessionId = res.externalSessionId ?? existingSession?.externalSessionId ?? null;
      this.specialistRepo.upsertSession({
        workspaceId: workspace.id,
        specialistId: specialist.id,
        externalSessionId: nextSessionId,
        worktreePath: workingDir,
        branchName,
      });

      if (res.rateLimited) {
        const limited = this.setAgentStatus(account.id, 'rate_limited', res.errorMessage ?? 'Rate limit');
        if (limited) {
          this.emitWs({ type: 'agent:rate_limited', agent: limited, reason: res.errorMessage ?? 'Rate limit' });
        }
      } else if (res.exitCode !== 0 && !res.text) {
        this.setAgentStatus(account.id, 'error', res.errorMessage ?? 'Specialist failed');
      } else {
        this.setAgentStatus(account.id, 'ready', null);
      }

      if (task) {
        const updatedTask = this.repo.updateTask(task.id, {
          status: res.exitCode === 0 && !res.rateLimited ? 'review' : 'in_progress',
        });
        if (updatedTask) this.emitWs({ type: 'task:updated', task: updatedTask });
      }

      const replyMsg = this.repo.createMessage({
        workspaceId: workspace.id,
        fromId: specialist.slug,
        toId: fromId,
        type: 'reply',
        content: res.text || res.errorMessage || '(sin respuesta)',
        metadataJson: JSON.stringify({
          specialistId: specialist.id,
          specialistSlug: specialist.slug,
          accountId: account.id,
          externalSessionId: nextSessionId,
          worktreePath: workingDir,
          branchName,
          exitCode: res.exitCode,
          rateLimited: res.rateLimited,
        }),
      });
      this.emitWs({ type: 'message:created', message: replyMsg });
      this.emitWs({ type: 'diff:updated', workspaceId: workspace.id, agentId: specialist.slug });

      return {
        specialist,
        account,
        message: replyMsg,
        externalSessionId: nextSessionId,
        worktreePath: workingDir,
        branchName,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setAgentStatus(account.id, 'error', msg);
      throw err;
    }
  }

  switchSpecialistAccount(
    workspaceId: string,
    specialistIdOrSlug: string,
    newAccountId: string,
    reason?: string
  ): { specialist: Specialist; message: Message; briefing: string } {
    if (!this.specialistRepo) {
      throw new Error('SpecialistRepository is not initialized.');
    }

    const workspace = this.repo.getWorkspace(workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`);

    const specialist =
      this.specialistRepo.get(specialistIdOrSlug) ?? this.specialistRepo.getBySlug(specialistIdOrSlug);
    if (!specialist) throw new Error(`Specialist not found: ${specialistIdOrSlug}`);

    const newAccount = this.repo.getAgent(newAccountId);
    if (!newAccount) throw new Error(`Account not found: ${newAccountId}`);

    const oldAccount = this.repo.getAgent(specialist.accountId);
    const updated = this.specialistRepo.update(specialist.id, { accountId: newAccount.id })!;

    // Clear ONLY this specialist's externalSessionId; preserve its worktree and ALL other specialists' sessions
    this.specialistRepo.clearExternalSession(workspaceId, specialist.id);
    this.repo.clearThreadSessionsForSpecialist(specialist.id);

    const recentMessages = this.repo
      .listMessages(workspaceId, { limit: 10 })
      .map((m) => `- [${m.type}] ${m.fromId} -> ${m.toId}: ${m.content.slice(0, 140)}`)
      .join('\n');
    const activeTasks = this.repo
      .listTasks(workspaceId)
      .filter((t) => t.status !== 'done')
      .map((t) => `- [${t.status}] ${t.title}`)
      .join('\n');
    const activeSessions = this.specialistRepo
      .listSessionsByWorkspace(workspaceId)
      .map((s) => {
        const sp = this.specialistRepo!.get(s.specialistId);
        return `- @${sp?.slug ?? s.specialistId}: session=${s.externalSessionId ?? 'none'}, branch=${s.branchName ?? 'workspace'}`;
      })
      .join('\n');

    const reasonText = reason || `Relevo manual a ${newAccount.name}`;
    const briefing = [
      `Relevo de cuenta para @${specialist.slug} (${specialist.name}): ${oldAccount?.name ?? specialist.accountId} -> ${newAccount.name} (${newAccount.provider}/${newAccount.model}).`,
      `Motivo: ${reasonText}`,
      activeTasks ? `Tareas activas:\n${activeTasks}` : 'Tareas activas: ninguna.',
      activeSessions ? `Sesiones aisladas en workspace:\n${activeSessions}` : '',
      recentMessages ? `Mensajes recientes:\n${recentMessages}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    this.pendingSpecialistBriefing.set(`${workspaceId}:${specialist.id}`, briefing);
    this.emitWs({ type: 'specialist:updated', specialist: updated });

    const message = this.repo.createMessage({
      workspaceId,
      fromId: oldAccount?.id ?? specialist.slug,
      toId: specialist.slug,
      type: 'handoff',
      content: `Relevo de cuenta en @${specialist.slug} (${specialist.name}): ${oldAccount?.name ?? specialist.accountId} → ${newAccount.name} (${reasonText}). Worktree y sesiones de los demás especialistas intactos.`,
      metadataJson: JSON.stringify({
        specialistId: specialist.id,
        specialistSlug: specialist.slug,
        fromAccountId: specialist.accountId,
        toAccountId: newAccount.id,
        reason: reasonText,
      }),
    });
    this.emitWs({ type: 'message:created', message });

    return { specialist: updated, message, briefing };
  }

  getDiffs(workspaceId: string): WorktreeDiff[] {
    const workspace = this.repo.getWorkspace(workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`);

    const agents = this.repo.listAgents();
    const sessions = this.repo.listSessionsByWorkspace(workspaceId);
    const diffs: WorktreeDiff[] = [];
    const seenPaths = new Set<string>();

    for (const sess of sessions) {
      const agent = agents.find((a) => a.id === sess.agentId);
      if (!agent || agent.role === 'architect') continue;
      const wtPath = sess.worktreePath || workspace.path;
      seenPaths.add(wtPath);
      diffs.push(
        this.workspaceManager.getDiff(wtPath, agent.id, agent.name, sess.branchName, workspace.mode)
      );
    }

    if (this.specialistRepo) {
      const specSessions = this.specialistRepo.listSessionsByWorkspace(workspaceId);
      for (const sess of specSessions) {
        if (!sess.worktreePath || !sess.branchName) continue;
        if (seenPaths.has(sess.worktreePath)) continue;
        const spec = this.specialistRepo.get(sess.specialistId);
        if (!spec || !spec.useWorktree) continue;
        seenPaths.add(sess.worktreePath);
        diffs.push(
          this.workspaceManager.getDiff(sess.worktreePath, spec.slug, spec.name, sess.branchName, workspace.mode)
        );
      }
    }

    return diffs;
  }

  mergeDevWorktree(
    workspaceId: string,
    agentId: string
  ): { merged: boolean; message: string; conflictedFiles: string[] } {
    const workspace = this.repo.getWorkspace(workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`);

    const session = this.repo.getSession(workspaceId, agentId);
    let worktreePath = session?.worktreePath ?? null;
    let branchName = session?.branchName ?? null;

    if ((!worktreePath || !branchName) && this.specialistRepo) {
      const spec = this.specialistRepo.get(agentId) ?? this.specialistRepo.getBySlug(agentId);
      if (spec) {
        const specSession = this.specialistRepo.getSession(workspaceId, spec.id);
        worktreePath = specSession?.worktreePath ?? null;
        branchName = specSession?.branchName ?? null;
      }
    }

    if (!worktreePath || !branchName) {
      return { merged: false, message: 'El agente no tiene un worktree Git activo en este workspace.', conflictedFiles: [] };
    }

    const res = this.workspaceManager.mergeWorktree(workspace, worktreePath, branchName);
    const sysMsg = this.repo.createMessage({
      workspaceId,
      fromId: 'system',
      toId: 'human',
      type: 'review',
      content: res.merged
        ? `Merge completado para ${agentId} (${branchName}): ${res.message}`
        : `Merge fallido para ${agentId} (${branchName}): ${res.message}`,
    });
    this.emitWs({ type: 'message:created', message: sysMsg });
    if (res.merged) {
      this.emitWs({ type: 'diff:updated', workspaceId, agentId });
    }
    return res;
  }

  private formatRosterForArchitect(workspaceId: string, architectId: string): string {
    const agents = this.repo.listAgents().filter((a) => a.id !== architectId);
    const sessions = this.repo.listSessionsByWorkspace(workspaceId);
    const sessionMap = new Map(sessions.map((s) => [s.agentId, s]));
    const lines = agents.map((a) => {
      const s = sessionMap.get(a.id);
      return `- ${a.name} (id=${a.id}, role=${a.role}, provider=${a.provider}/${a.model}, status=${a.status}, session_id=${s?.externalSessionId ?? 'none'})`;
    });
    return `Equipo disponible (podés delegarles vía herramientas MCP team_dispatch_dev / team_message_dev):\n${lines.join('\n')}`;
  }
}
