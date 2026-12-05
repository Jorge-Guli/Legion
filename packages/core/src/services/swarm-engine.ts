import { EventEmitter } from 'node:events';
import {
  SWARM_MEMBER_NAME_REGEX,
  type BoardMessage,
  type Swarm,
  type SwarmChannel,
  type SwarmMember,
  type SwarmMemberRole,
  type SwarmWorkspaceMode,
  type WsEvent,
} from '@legion/shared';
import type { AdapterRegistry } from '../adapters/registry.js';
import type { LegionRepository } from '../db/repositories.js';
import type { SwarmRepository } from '../db/swarm-repository.js';
import { buildMcpEndpointUrl, generateAgentMcpConfig } from './mcp-config-gen.js';
import type { OrchestratorOptions } from './team-orchestrator.js';
import type { WorkspaceManager } from './workspace-manager.js';

export interface ParsedBoardSignals {
  mentions: string[];
  isDone: boolean;
  isStall: boolean;
}

export interface AddSwarmMemberInput {
  name: string;
  agentId: string;
  modelOverride?: string | null;
  role?: SwarmMemberRole;
  brief: string;
  workspaceMode?: SwarmWorkspaceMode;
  channels?: string[];
}

export interface PostBoardMessageInput {
  authorName: string;
  authorAgentId?: string | null;
  text: string;
  channel?: string;
}

const MENTION_REGEX = /(?<![a-zA-Z0-9._-])@(#?[a-z0-9][a-z0-9_-]*\*?)/gi;

export function parseMentions(text: string): ParsedBoardSignals {
  const found: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  const regex = new RegExp(MENTION_REGEX.source, 'gi');
  while ((match = regex.exec(text)) !== null) {
    const token = match[1].toLowerCase();
    if (!seen.has(token)) {
      seen.add(token);
      found.push(token);
    }
  }
  return {
    mentions: found,
    isDone: /\[done\]/i.test(text),
    isStall: /\[stall\]/i.test(text),
  };
}

function validateMemberName(name: string): void {
  if (!SWARM_MEMBER_NAME_REGEX.test(name) || name === 'all' || name === 'human') {
    throw new Error(
      `Invalid swarm member name "${name}". Must match ^[a-z0-9][a-z0-9_-]{0,23}$ and cannot be "all" or "human".`
    );
  }
}

export class SwarmEngine extends EventEmitter {
  private runningTurns = new Set<string>();
  private queuedWakeups = new Set<string>();
  private pendingWakeups = new Set<string>();
  private swarmInFlight = new Map<string, Set<Promise<void>>>();

  constructor(
    private readonly repo: LegionRepository,
    private readonly swarmRepo: SwarmRepository,
    private readonly adapters: AdapterRegistry,
    private readonly workspaceManager: WorkspaceManager,
    private readonly opts: OrchestratorOptions
  ) {
    super();
  }

  emitWs(event: WsEvent): void {
    this.emit('ws', event);
  }

  createSwarm(workspaceId: string, title: string, maxTurns = 30): Swarm {
    const workspace = this.repo.getWorkspace(workspaceId);
    if (!workspace) {
      throw new Error(`Workspace not found: ${workspaceId}`);
    }
    const swarm = this.swarmRepo.createSwarm({ workspaceId, title, maxTurns });
    const mainChannel = this.swarmRepo.createChannel({
      swarmId: swarm.id,
      name: 'main',
      topic: 'Canal principal del swarm',
    });
    this.emitWs({ type: 'swarm:updated', swarm });
    this.emitWs({ type: 'swarm:channel_created', channel: mainChannel });
    return swarm;
  }

  listSwarms(workspaceId: string): Swarm[] {
    return this.swarmRepo.listSwarmsByWorkspace(workspaceId);
  }

  getSwarmSnapshot(swarmId: string): {
    swarm: Swarm;
    channels: SwarmChannel[];
    members: SwarmMember[];
    messages: BoardMessage[];
  } | null {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) return null;
    return {
      swarm,
      channels: this.swarmRepo.listChannels(swarmId),
      members: this.swarmRepo.listMembers(swarmId),
      messages: this.swarmRepo.listBoardMessages(swarmId, { limit: 200 }),
    };
  }

  listMessages(
    swarmId: string,
    opts?: { since?: number; seqs?: number[]; channel?: string; limit?: number }
  ): BoardMessage[] {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);
    return this.swarmRepo.listBoardMessages(swarmId, opts);
  }

  createChannel(swarmId: string, name: string, topic = ''): SwarmChannel {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);
    const normalized = name.toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(normalized)) {
      throw new Error(`Invalid channel name "${name}". Must match ^[a-z0-9][a-z0-9_-]{0,47}$.`);
    }
    const existing = this.swarmRepo.getChannel(swarmId, normalized);
    if (existing) {
      return existing;
    }
    const channel = this.swarmRepo.createChannel({ swarmId, name: normalized, topic });
    this.emitWs({ type: 'swarm:channel_created', channel });
    return channel;
  }

  addMember(swarmId: string, input: AddSwarmMemberInput): SwarmMember {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);

    validateMemberName(input.name);
    if (this.swarmRepo.getMember(swarmId, input.name)) {
      throw new Error(`Swarm member "${input.name}" already exists in swarm ${swarmId}`);
    }

    const agent = this.repo.getAgent(input.agentId);
    if (!agent) throw new Error(`Agent not found: ${input.agentId}`);

    const workspace = this.repo.getWorkspace(swarm.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${swarm.workspaceId}`);

    const workspaceMode: SwarmWorkspaceMode = input.workspaceMode ?? 'inherit';
    const role: SwarmMemberRole = input.role ?? 'worker';
    const channels =
      input.channels && input.channels.length > 0
        ? Array.from(new Set(input.channels.map((c) => c.toLowerCase())))
        : ['main'];

    let worktreePath: string | null = null;
    let branchName: string | null = null;
    if (workspaceMode === 'worktree' && workspace.mode === 'git') {
      const wt = this.workspaceManager.ensureWorktree(workspace, `swarm-${swarmId.slice(0, 6)}-${input.name}`);
      worktreePath = wt.workingDir;
      branchName = wt.branchName;
    }

    const member = this.swarmRepo.createMember({
      swarmId,
      name: input.name,
      agentId: agent.id,
      modelOverride: input.modelOverride ?? null,
      role,
      brief: input.brief,
      workspaceMode,
      worktreePath,
      branchName,
      channels,
      state: 'waiting',
    });

    this.emitWs({ type: 'swarm:member_updated', member });

    const primaryChannel = member.channels[0] ?? 'main';
    const briefAuthor = member.name === 'coordinator' ? 'human' : 'coordinator';
    this.postMessage(swarmId, {
      authorName: briefAuthor,
      text: `@${member.name} ${member.brief}`,
      channel: primaryChannel,
    });

    return member;
  }

  postMessage(swarmId: string, input: PostBoardMessageInput): BoardMessage {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);

    const channel = (input.channel || 'main').toLowerCase();
    const { mentions, isDone, isStall } = parseMentions(input.text);

    const message = this.swarmRepo.appendBoardMessage({
      swarmId,
      channel,
      authorName: input.authorName,
      authorAgentId: input.authorAgentId ?? null,
      text: input.text,
      mentions,
      isDone,
      isStall,
    });
    this.emitWs({ type: 'swarm:board_message', message });

    if (input.authorName === 'coordinator' && isDone && mentions.length === 0) {
      const doneSwarm = this.swarmRepo.updateSwarm(swarmId, { status: 'done' });
      if (doneSwarm) {
        this.emitWs({ type: 'swarm:updated', swarm: doneSwarm });
      }
      return message;
    }

    if (swarm.status !== 'active' || mentions.length === 0) {
      return message;
    }

    const members = this.swarmRepo.listMembers(swarmId);
    for (const member of members) {
      if (member.state === 'killed' || member.state === 'rate_limited') continue;
      if (member.name === input.authorName) continue;

      const canSeeChannel = channel === 'main' || member.channels.includes(channel);
      if (!canSeeChannel) continue;

      if (this.matchesMentions(member, mentions)) {
        this.scheduleWakeup(swarmId, member.name);
      }
    }

    return message;
  }

  private matchesMentions(member: SwarmMember, mentions: string[]): boolean {
    for (const mention of mentions) {
      if (mention === 'all') return true;
      if (mention.startsWith('#')) {
        if (member.channels.includes(mention.slice(1))) return true;
        continue;
      }
      if (mention.endsWith('-*')) {
        const prefix = mention.slice(0, -1);
        if (member.name.startsWith(prefix)) return true;
        continue;
      }
      if (member.name === mention || member.name.startsWith(`${mention}-`)) {
        return true;
      }
    }
    return false;
  }

  scheduleWakeup(swarmId: string, memberName: string): void {
    const key = `${swarmId}:${memberName}`;
    if (this.runningTurns.has(key) || this.queuedWakeups.has(key)) {
      this.pendingWakeups.add(key);
      return;
    }

    this.queuedWakeups.add(key);
    const promise = new Promise<void>((resolve) => {
      setTimeout(async () => {
        this.queuedWakeups.delete(key);
        try {
          await this.runMemberTurn(swarmId, memberName);
        } catch {
          // Errors inside runMemberTurn are already captured in member state
        } finally {
          resolve();
        }
      }, 0);
    });

    let set = this.swarmInFlight.get(swarmId);
    if (!set) {
      set = new Set();
      this.swarmInFlight.set(swarmId, set);
    }
    set.add(promise);
    promise.finally(() => {
      set?.delete(promise);
      if (set && set.size === 0) {
        this.swarmInFlight.delete(swarmId);
      }
    });
  }

  async waitForSwarmIdle(swarmId: string, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const set = this.swarmInFlight.get(swarmId);
      const hasPending = Array.from(this.pendingWakeups).some((k) => k.startsWith(`${swarmId}:`));
      if ((!set || set.size === 0) && !hasPending) {
        return;
      }
      if (set && set.size > 0) {
        await Promise.race([
          Promise.all(Array.from(set)),
          new Promise<void>((r) => setTimeout(r, 50)),
        ]);
      } else {
        await new Promise<void>((r) => setTimeout(r, 10));
      }
    }
    throw new Error(`Timed out waiting for swarm ${swarmId} to become idle`);
  }

  async runMemberTurn(swarmId: string, memberName: string): Promise<void> {
    const key = `${swarmId}:${memberName}`;
    if (this.runningTurns.has(key)) {
      this.pendingWakeups.add(key);
      return;
    }

    this.runningTurns.add(key);
    try {
      const swarm = this.swarmRepo.getSwarm(swarmId);
      if (!swarm || swarm.status !== 'active') return;

      const member = this.swarmRepo.getMember(swarmId, memberName);
      if (!member || member.state === 'killed' || member.state === 'rate_limited') return;

      const visibleChannels = Array.from(new Set(['main', ...member.channels]));
      const unread = this.swarmRepo.listBoardMessages(swarmId, {
        since: member.lastReadSeq,
        channels: visibleChannels,
        limit: 100,
      });
      if (unread.length === 0) return;

      if (swarm.turnCount >= swarm.maxTurns) {
        const paused = this.swarmRepo.updateSwarm(swarmId, { status: 'paused' });
        if (paused) {
          this.emitWs({ type: 'swarm:updated', swarm: paused });
        }
        const limitMsg = this.swarmRepo.appendBoardMessage({
          swarmId,
          channel: 'main',
          authorName: 'system',
          authorAgentId: null,
          text: `[paused] Límite de turnos alcanzado (${swarm.turnCount}/${swarm.maxTurns}). Usá resume para continuar.`,
          mentions: [],
          isDone: false,
          isStall: false,
        });
        this.emitWs({ type: 'swarm:board_message', message: limitMsg });
        return;
      }

      const agent = this.repo.getAgent(member.agentId);
      if (!agent) {
        const stopped = this.swarmRepo.updateMember(swarmId, memberName, {
          state: 'stopped',
          lastError: `Bound agent not found: ${member.agentId}`,
        });
        if (stopped) this.emitWs({ type: 'swarm:member_updated', member: stopped });
        return;
      }

      const workspace = this.repo.getWorkspace(swarm.workspaceId);
      if (!workspace) return;

      const incremented = this.swarmRepo.incrementTurnCount(swarmId);
      if (incremented) {
        this.emitWs({ type: 'swarm:updated', swarm: incremented });
      }

      const workingMember = this.swarmRepo.updateMember(swarmId, memberName, {
        state: 'working',
        lastError: null,
      });
      if (workingMember) {
        this.emitWs({ type: 'swarm:member_updated', member: workingMember });
      }

      const prompt = this.buildWorkerPrompt(swarm, member, unread);
      const cwd = member.worktreePath ?? workspace.path;
      const effectiveAgent = member.modelOverride ? { ...agent, model: member.modelOverride } : agent;
      const mcpConfigPath = generateAgentMcpConfig({
        dataDir: this.opts.dataDir,
        workspaceId: workspace.id,
        agentId: agent.id,
        mcpUrl: this.opts.mcpUrl,
        swarmId,
        memberName: member.name,
      });

      const mcpUrl = buildMcpEndpointUrl({
        mcpUrl: this.opts.mcpUrl,
        workspaceId: workspace.id,
        agentId: agent.id,
        swarmId,
        memberName: member.name,
      });

      const postCountBefore = this.swarmRepo.countAuthorMessages(swarmId, member.name);

      const adapter = this.adapters.get(agent.provider);
      const res = await adapter.run({
        agent: effectiveAgent,
        prompt,
        cwd,
        externalSessionId: member.externalSessionId,
        mcpConfigPath,
        mcpUrl,
        apiKey: this.repo.getAgentApiKey(agent.id),
        permissionMode: member.role === 'worker' ? 'acceptEdits' : 'plan',
      });

      const latestMember = this.swarmRepo.getMember(swarmId, memberName);
      if (!latestMember || latestMember.state === 'killed') {
        return;
      }

      const nextSessionId = res.externalSessionId ?? latestMember.externalSessionId;

      if (res.rateLimited) {
        const limited = this.swarmRepo.updateMember(swarmId, memberName, {
          state: 'rate_limited',
          lastError: res.errorMessage ?? 'Rate limit exceeded',
          externalSessionId: nextSessionId,
        });
        if (limited) {
          this.emitWs({ type: 'swarm:member_updated', member: limited });
        }
        this.postMessage(swarmId, {
          authorName: 'system',
          text: `[rate_limit] @${member.name} agotó cuota (${res.errorMessage ?? 'rate limit'}). Relevalo con swarm_switch_account para continuar sin perder worktree ni historial.`,
          channel: member.channels[0] ?? 'main',
        });
        return;
      }

      if (res.exitCode !== 0 && !res.text) {
        const stopped = this.swarmRepo.updateMember(swarmId, memberName, {
          state: 'stopped',
          lastError: res.errorMessage ?? `Exited with code ${res.exitCode}`,
          externalSessionId: nextSessionId,
        });
        if (stopped) {
          this.emitWs({ type: 'swarm:member_updated', member: stopped });
        }
        return;
      }

      const maxUnreadSeq = unread[unread.length - 1].seq;
      const waitingMember = this.swarmRepo.updateMember(swarmId, memberName, {
        state: 'waiting',
        lastError: null,
        externalSessionId: nextSessionId,
        lastReadSeq: Math.max(latestMember.lastReadSeq, maxUnreadSeq),
      });
      if (waitingMember) {
        this.emitWs({ type: 'swarm:member_updated', member: waitingMember });
      }

      const postCountAfter = this.swarmRepo.countAuthorMessages(swarmId, member.name);
      if (postCountAfter === postCountBefore && res.text.trim().length > 0) {
        const replyChannel = unread[unread.length - 1].channel || member.channels[0] || 'main';
        this.postMessage(swarmId, {
          authorName: member.name,
          authorAgentId: agent.id,
          text: res.text.trim(),
          channel: replyChannel,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const latest = this.swarmRepo.getMember(swarmId, memberName);
      if (latest && latest.state !== 'killed') {
        const stopped = this.swarmRepo.updateMember(swarmId, memberName, {
          state: 'stopped',
          lastError: msg,
        });
        if (stopped) {
          this.emitWs({ type: 'swarm:member_updated', member: stopped });
        }
      }
    } finally {
      this.runningTurns.delete(key);
      if (this.pendingWakeups.delete(key)) {
        const swarmAfter = this.swarmRepo.getSwarm(swarmId);
        const memberAfter = this.swarmRepo.getMember(swarmId, memberName);
        if (
          swarmAfter?.status === 'active' &&
          memberAfter &&
          memberAfter.state !== 'killed' &&
          memberAfter.state !== 'rate_limited'
        ) {
          this.scheduleWakeup(swarmId, memberName);
        }
      }
    }
  }

  switchMemberAccount(swarmId: string, memberName: string, newAgentId: string, reason?: string): SwarmMember {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);

    const member = this.swarmRepo.getMember(swarmId, memberName);
    if (!member) throw new Error(`Swarm member not found: ${memberName}`);
    if (member.state === 'killed') throw new Error(`Cannot switch account of killed member: ${memberName}`);

    const newAgent = this.repo.getAgent(newAgentId);
    if (!newAgent) throw new Error(`Agent not found: ${newAgentId}`);

    const updated = this.swarmRepo.updateMember(swarmId, memberName, {
      agentId: newAgent.id,
      externalSessionId: null,
      state: 'waiting',
      lastError: null,
      lastReadSeq: Math.max(0, member.lastReadSeq - 5),
    })!;

    this.emitWs({ type: 'swarm:member_updated', member: updated });

    const primaryChannel = updated.channels[0] ?? 'main';
    const reasonSuffix = reason ? `: ${reason}` : '';
    this.postMessage(swarmId, {
      authorName: 'system',
      text: `[handoff] @${memberName} relevado a ${newAgent.name} (${newAgent.provider}/${newAgent.model})${reasonSuffix}. Continuá con el mismo worktree y contexto.`,
      channel: primaryChannel,
    });

    return updated;
  }

  pauseSwarm(swarmId: string): Swarm {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);
    const updated = this.swarmRepo.updateSwarm(swarmId, { status: 'paused' })!;
    this.emitWs({ type: 'swarm:updated', swarm: updated });
    return updated;
  }

  resumeSwarm(swarmId: string): Swarm {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);
    const updated = this.swarmRepo.updateSwarm(swarmId, { status: 'active' })!;
    this.emitWs({ type: 'swarm:updated', swarm: updated });

    const members = this.swarmRepo.listMembers(swarmId);
    for (const member of members) {
      if (member.state === 'killed' || member.state === 'rate_limited') continue;
      const visibleChannels = Array.from(new Set(['main', ...member.channels]));
      const unread = this.swarmRepo.listBoardMessages(swarmId, {
        since: member.lastReadSeq,
        channels: visibleChannels,
        limit: 100,
      });
      const hasMentionForMember = unread.some(
        (m) => m.authorName !== member.name && this.matchesMentions(member, m.mentions)
      );
      if (hasMentionForMember) {
        this.scheduleWakeup(swarmId, member.name);
      }
    }
    return updated;
  }

  killMember(swarmId: string, memberName: string): SwarmMember {
    const member = this.swarmRepo.getMember(swarmId, memberName);
    if (!member) throw new Error(`Swarm member not found: ${memberName}`);
    const killed = this.swarmRepo.updateMember(swarmId, memberName, { state: 'killed' })!;
    this.emitWs({ type: 'swarm:member_updated', member: killed });
    return killed;
  }

  checkStall(swarmId: string): { stalled: boolean; message: BoardMessage | null } {
    const swarm = this.swarmRepo.getSwarm(swarmId);
    if (!swarm) throw new Error(`Swarm not found: ${swarmId}`);
    if (swarm.status === 'done') {
      return { stalled: false, message: null };
    }
    const activeMembers = this.swarmRepo.listMembers(swarmId).filter((m) => m.state !== 'killed');
    if (activeMembers.length > 0 && activeMembers.every((m) => m.state === 'waiting')) {
      const message = this.postMessage(swarmId, {
        authorName: 'system',
        text: '@coordinator [stall] Todos los miembros activos están en espera (waiting) y el swarm sigue abierto.',
        channel: 'main',
      });
      return { stalled: true, message };
    }
    return { stalled: false, message: null };
  }

  private buildWorkerPrompt(swarm: Swarm, member: SwarmMember, unread: BoardMessage[]): string {
    const lines = unread.map((m) => `#${m.seq} [${m.channel}] ${m.authorName}: ${m.text}`).join('\n');
    return [
      '<swarm_worker>',
      `Swarm: "${swarm.title}" (id=${swarm.id}, turn=${swarm.turnCount + 1}/${swarm.maxTurns})`,
      `Identity: @${member.name} | Role: ${member.role} | Channels: ${member.channels.join(', ')}`,
      member.worktreePath ? `Worktree: ${member.worktreePath} (branch: ${member.branchName ?? 'detached'})` : 'Workspace: inherited',
      `Brief: ${member.brief}`,
      '',
      'Unread board messages:',
      lines,
      '',
      'Instructions:',
      '- Use Legion Swarm MCP tools to coordinate on the shared message board:',
      '  - `board_post`: publish updates or handoffs (tag peers with @name, @all, or @#channel; include [done] when finished).',
      '  - `board_read`: read earlier messages (since, seqs, channel).',
      '  - `swarm_status`: inspect swarm state, channels, and member roster.',
      '  - `swarm_add_member`: spawn specialized helper members when needed.',
      '  - `swarm_switch_account`: request account failover for a rate-limited member.',
      '- Keep posts concise and actionable. If you do not call `board_post`, your final response text will be posted to the board automatically.',
      '</swarm_worker>',
    ].join('\n');
  }
}
