import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { LegionRepository } from '../db/repositories.js';
import type { SwarmEngine } from '../services/swarm-engine.js';
import type { TeamOrchestrator } from '../services/team-orchestrator.js';

export interface McpContextDefaults {
  workspaceId?: string;
  agentId?: string;
  swarmId?: string;
  memberName?: string;
}

function textResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function createLegionMcpServer(
  repo: LegionRepository,
  orchestrator: TeamOrchestrator,
  defaults: McpContextDefaults = {},
  swarmEngine?: SwarmEngine
): McpServer {
  const server = new McpServer({
    name: 'legion-team-mcp',
    version: '0.1.0',
  });

  const resolveWorkspaceId = (provided?: string): string => {
    const id = provided || defaults.workspaceId || repo.listWorkspaces()[0]?.id;
    if (!id) throw new Error('No workspaceId provided and no workspaces exist yet.');
    return id;
  };

  const resolveAgentId = (provided?: string): string => {
    const id = provided || defaults.agentId || repo.getActiveArchitect()?.id;
    if (!id) throw new Error('No agentId provided and no active agent resolved.');
    return id;
  };

  server.registerTool(
    'team_dispatch_dev',
    {
      description: 'Dispatch a coding or research task to a Dev agent in its isolated worktree/session.',
      inputSchema: {
        workspaceId: z.string().optional(),
        agentId: z.string().describe('Target Dev agent ID from roster'),
        prompt: z.string().describe('Clear task instructions for the Dev'),
        taskTitle: z.string().optional().describe('Optional short task title for the team board'),
      },
    },
    async ({ workspaceId, agentId, prompt, taskTitle }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const fromId = defaults.agentId || repo.getActiveArchitect()?.id || 'architect';
      const result = await orchestrator.dispatchDev({
        workspaceId: wsId,
        agentId,
        prompt,
        taskTitle,
        fromAgentId: fromId,
      });
      return textResult(result);
    }
  );

  server.registerTool(
    'team_message_dev',
    {
      description: 'Send follow-up instructions or review feedback to a Dev reusing its active --resume session.',
      inputSchema: {
        workspaceId: z.string().optional(),
        agentId: z.string().describe('Target Dev agent ID'),
        prompt: z.string().describe('Follow-up prompt or feedback'),
      },
    },
    async ({ workspaceId, agentId, prompt }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const fromId = defaults.agentId || repo.getActiveArchitect()?.id || 'architect';
      const result = await orchestrator.dispatchDev({
        workspaceId: wsId,
        agentId,
        prompt,
        fromAgentId: fromId,
      });
      return textResult(result);
    }
  );

  server.registerTool(
    'team_status',
    {
      description: 'Inspect current team roster, active Architect, Dev sessions, tasks, and file locks.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async ({ workspaceId }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      return textResult({
        workspace: repo.getWorkspace(wsId),
        agents: repo.listAgents(),
        sessions: repo.listSessionsByWorkspace(wsId),
        tasks: repo.listTasks(wsId),
        locks: repo.listLocks(wsId),
      });
    }
  );

  server.registerTool(
    'team_review_diff',
    {
      description: 'Retrieve git status and unified diffs from Dev worktrees in the workspace.',
      inputSchema: {
        workspaceId: z.string().optional(),
        agentId: z.string().optional().describe('Optional filter for a specific Dev agent'),
      },
    },
    async ({ workspaceId, agentId }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const diffs = orchestrator.getDiffs(wsId);
      const filtered = agentId ? diffs.filter((d) => d.agentId === agentId) : diffs;
      return textResult(filtered);
    }
  );

  server.registerTool(
    'mail_send',
    {
      description: 'Send a peer-to-peer message to another agent (or "all") in the shared workspace mailbox.',
      inputSchema: {
        workspaceId: z.string().optional(),
        fromId: z.string().optional(),
        toId: z.string().describe('Recipient agent ID or "all"'),
        content: z.string().describe('Message body'),
      },
    },
    async ({ workspaceId, fromId, toId, content }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const sender = resolveAgentId(fromId);
      const message = orchestrator.sendTeamMail({
        workspaceId: wsId,
        fromId: sender,
        toId,
        content,
      });
      return textResult(message);
    }
  );

  server.registerTool(
    'mail_inbox',
    {
      description: 'Read recent mailbox messages addressed to an agent or the team.',
      inputSchema: {
        workspaceId: z.string().optional(),
        agentId: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async ({ workspaceId, agentId, limit }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const target = agentId || defaults.agentId;
      const messages = repo.listMessages(wsId, { toId: target, limit: limit ?? 30 });
      return textResult(messages);
    }
  );

  server.registerTool(
    'file_lock',
    {
      description: 'Acquire an advisory lock on a file path (critical in non-git folder workspaces or shared branches).',
      inputSchema: {
        workspaceId: z.string().optional(),
        filePath: z.string().describe('Relative file path inside workspace'),
        agentId: z.string().optional(),
        reason: z.string().optional(),
        ttlMinutes: z.number().int().min(1).max(240).optional(),
      },
    },
    async ({ workspaceId, filePath, agentId, reason, ttlMinutes }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const owner = resolveAgentId(agentId);
      const result = orchestrator.acquireFileLock({
        workspaceId: wsId,
        filePath,
        agentId: owner,
        reason,
        ttlMinutes,
      });
      return textResult(result);
    }
  );

  server.registerTool(
    'file_unlock',
    {
      description: 'Release an advisory file lock previously acquired by an agent.',
      inputSchema: {
        workspaceId: z.string().optional(),
        filePath: z.string(),
        agentId: z.string().optional(),
      },
    },
    async ({ workspaceId, filePath, agentId }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const owner = agentId || defaults.agentId;
      const released = orchestrator.releaseFileLock(wsId, filePath, owner);
      return textResult({ released, filePath });
    }
  );

  // --- Hermes 2-Layer Specialist MCP Tools (v0.4) ---
  server.registerTool(
    'delegate_task',
    {
      description: 'Delegate a task to an enabled Specialist by @slug with its own isolated session and optional worktree.',
      inputSchema: {
        workspaceId: z.string().optional(),
        specialistSlug: z.string().describe('Target specialist slug (e.g. arquitecto, dev-backend, qa, investigador)'),
        prompt: z.string().describe('Clear, verifiable task instructions for the specialist'),
        taskTitle: z.string().optional().describe('Optional short title for the workspace task list'),
        fromSlug: z.string().optional().describe('Caller specialist slug'),
      },
    },
    async ({ workspaceId, specialistSlug, prompt, taskTitle, fromSlug }) => {
      const wsId = resolveWorkspaceId(workspaceId);
      const result = await orchestrator.delegateTask({
        workspaceId: wsId,
        specialistSlug,
        prompt,
        taskTitle,
        fromSlug,
      });
      return textResult(result);
    }
  );

  server.registerTool(
    'list_specialists',
    {
      description: 'List all enabled Specialists, their bound LLM accounts, permission modes, and worktree isolation settings.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async () => {
      const accounts = new Map(repo.listAgents().map((a) => [a.id, a]));
      const specialists = orchestrator
        .listSpecialists()
        .filter((s) => s.enabled)
        .map((s) => {
          const acc = accounts.get(s.accountId);
          return {
            id: s.id,
            slug: s.slug,
            name: s.name,
            description: s.description,
            permissionMode: s.permissionMode,
            useWorktree: s.useWorktree,
            isPrimary: s.isPrimary,
            accountId: s.accountId,
            accountName: acc?.name ?? null,
            provider: acc?.provider ?? null,
            model: s.modelOverride ?? acc?.model ?? null,
          };
        });
      return textResult({ specialists });
    }
  );

  // --- Swarm v0.2 MCP Tools ---
  const requireSwarmEngine = (): SwarmEngine => {
    if (!swarmEngine) throw new Error('SwarmEngine is not initialized in this server.');
    return swarmEngine;
  };

  const resolveSwarmId = (provided?: string): string => {
    const id = provided || defaults.swarmId;
    if (!id) throw new Error('No swarmId provided and no default swarmId in MCP context.');
    return id;
  };

  server.registerTool(
    'board_post',
    {
      description: 'Post a message to the Swarm message board (#seq), optionally mentioning @name, @all, @#channel, or [done].',
      inputSchema: {
        swarmId: z.string().optional(),
        channel: z.string().optional().describe('Target channel name (default: main)'),
        authorName: z.string().optional().describe('Author member name (defaults to caller memberName)'),
        text: z.string().describe('Message text'),
      },
    },
    async ({ swarmId, channel, authorName, text }) => {
      const engine = requireSwarmEngine();
      const sId = resolveSwarmId(swarmId);
      const author = authorName || defaults.memberName || 'coordinator';
      const message = engine.postMessage(sId, {
        authorName: author,
        authorAgentId: defaults.agentId ?? null,
        text,
        channel,
      });
      return textResult(message);
    }
  );

  server.registerTool(
    'board_read',
    {
      description: 'Read messages from the Swarm message board, oldest first.',
      inputSchema: {
        swarmId: z.string().optional(),
        since: z.number().int().min(0).optional().describe('Return messages with seq > since'),
        seqs: z.array(z.number().int().min(1)).optional().describe('Fetch exact sequence numbers'),
        channel: z.string().optional().describe('Filter by channel name'),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ swarmId, since, seqs, channel, limit }) => {
      const engine = requireSwarmEngine();
      const sId = resolveSwarmId(swarmId);
      const messages = engine.listMessages(sId, { since, seqs, channel, limit });
      return textResult({ messages });
    }
  );

  server.registerTool(
    'swarm_status',
    {
      description: 'Inspect current Swarm status, channels, and member roster.',
      inputSchema: {
        swarmId: z.string().optional(),
      },
    },
    async ({ swarmId }) => {
      const engine = requireSwarmEngine();
      const sId = resolveSwarmId(swarmId);
      const snapshot = engine.getSwarmSnapshot(sId);
      if (!snapshot) throw new Error(`Swarm not found: ${sId}`);
      return textResult({
        swarm: snapshot.swarm,
        channels: snapshot.channels,
        members: snapshot.members,
        headSeq: snapshot.messages[snapshot.messages.length - 1]?.seq ?? 0,
      });
    }
  );

  server.registerTool(
    'swarm_add_member',
    {
      description: 'Spawn a new Swarm member bound to an AgentProfile and post its public brief.',
      inputSchema: {
        swarmId: z.string().optional(),
        name: z.string().describe('Lowercase member name (^[a-z0-9][a-z0-9_-]{0,23}$)'),
        agentId: z.string().describe('AgentProfile ID to bind'),
        role: z.enum(['coordinator', 'worker', 'verifier']).optional(),
        brief: z.string().describe('Public assignment brief'),
        workspaceMode: z.enum(['inherit', 'worktree']).optional(),
        channels: z.array(z.string()).optional(),
        modelOverride: z.string().nullable().optional(),
      },
    },
    async ({ swarmId, name, agentId, role, brief, workspaceMode, channels, modelOverride }) => {
      const engine = requireSwarmEngine();
      const sId = resolveSwarmId(swarmId);
      const member = engine.addMember(sId, {
        name,
        agentId,
        role,
        brief,
        workspaceMode,
        channels,
        modelOverride,
      });
      return textResult(member);
    }
  );

  server.registerTool(
    'swarm_switch_account',
    {
      description: 'Re-bind a Swarm member to another AgentProfile (cross-vendor failover) keeping worktree and channels.',
      inputSchema: {
        swarmId: z.string().optional(),
        memberName: z.string().describe('Target member name'),
        newAgentId: z.string().describe('New AgentProfile ID'),
        reason: z.string().optional(),
      },
    },
    async ({ swarmId, memberName, newAgentId, reason }) => {
      const engine = requireSwarmEngine();
      const sId = resolveSwarmId(swarmId);
      const member = engine.switchMemberAccount(sId, memberName, newAgentId, reason);
      return textResult(member);
    }
  );

  server.registerTool(
    'swarm_kill_member',
    {
      description: 'Permanently mark a Swarm member as killed so it no longer wakes up.',
      inputSchema: {
        swarmId: z.string().optional(),
        memberName: z.string().describe('Target member name to kill'),
      },
    },
    async ({ swarmId, memberName }) => {
      const engine = requireSwarmEngine();
      const sId = resolveSwarmId(swarmId);
      const member = engine.killMember(sId, memberName);
      return textResult(member);
    }
  );

  server.registerTool(
    'swarm_create_channel',
    {
      description: 'Create a topic channel inside a Swarm for isolated sub-team discussions.',
      inputSchema: {
        swarmId: z.string().optional(),
        name: z.string().describe('Lowercase channel name'),
        topic: z.string().optional(),
      },
    },
    async ({ swarmId, name, topic }) => {
      const engine = requireSwarmEngine();
      const sId = resolveSwarmId(swarmId);
      const channel = engine.createChannel(sId, name, topic);
      return textResult(channel);
    }
  );

  return server;
}
