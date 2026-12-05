import type { HandoffPacket, Message } from '@legion/shared';
import type { LegionRepository } from '../db/repositories.js';
import type { WorkspaceManager } from './workspace-manager.js';

export class HandoffEngine {
  constructor(
    private readonly repo: LegionRepository,
    private readonly workspaceManager: WorkspaceManager
  ) {}

  buildHandoffPacket(input: {
    workspaceId: string;
    fromAgentId: string;
    toAgentId: string;
    reason: string;
  }): HandoffPacket {
    const workspace = this.repo.getWorkspace(input.workspaceId);
    if (!workspace) {
      throw new Error(`Workspace not found: ${input.workspaceId}`);
    }
    const fromAgent = this.repo.getAgent(input.fromAgentId);
    const toAgent = this.repo.getAgent(input.toAgentId);
    if (!toAgent) {
      throw new Error(`Target architect agent not found: ${input.toAgentId}`);
    }

    const allAgents = this.repo.listAgents();
    const sessions = this.repo.listSessionsByWorkspace(workspace.id);
    const sessionByAgent = new Map(sessions.map((s) => [s.agentId, s]));

    const devSessions = allAgents
      .filter((a) => a.id !== toAgent.id && (a.role === 'dev' || sessionByAgent.has(a.id)))
      .filter((a) => a.role === 'dev')
      .map((dev) => {
        const sess = sessionByAgent.get(dev.id);
        const workingDir = sess?.worktreePath || workspace.path;
        return {
          agentId: dev.id,
          agentName: dev.name,
          provider: dev.provider,
          model: dev.model,
          externalSessionId: sess?.externalSessionId ?? null,
          worktreePath: sess?.worktreePath ?? null,
          branchName: sess?.branchName ?? null,
          gitStatusSummary: this.workspaceManager.getStatusSummary(workingDir, workspace.mode),
        };
      });

    const activeTasks = this.repo.listTasks(workspace.id).filter((t) => t.status !== 'done');
    const recentMessages = this.repo.listMessages(workspace.id, { limit: 20 });
    const activeLocks = this.repo.listLocks(workspace.id);

    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspacePath: workspace.path,
      workspaceMode: workspace.mode,
      fromAgentId: fromAgent?.id ?? input.fromAgentId,
      fromAgentName: fromAgent?.name ?? input.fromAgentId,
      toAgentId: toAgent.id,
      toAgentName: toAgent.name,
      reason: input.reason,
      timestamp: new Date().toISOString(),
      activeTasks,
      recentMessages,
      activeLocks,
      devSessions,
    };
  }

  executeHandoff(input: {
    workspaceId: string;
    toAgentId: string;
    reason?: string;
    markFromRateLimited?: boolean;
  }): { packet: HandoffPacket; message: Message } {
    const currentArchitect = this.repo.getActiveArchitect();
    const fromAgentId = currentArchitect?.id ?? 'none';
    const reason = input.reason || 'Relevo manual de rol Arquitecto';

    const packet = this.buildHandoffPacket({
      workspaceId: input.workspaceId,
      fromAgentId,
      toAgentId: input.toAgentId,
      reason,
    });

    this.repo.db.exec('BEGIN IMMEDIATE');
    try {
      if (currentArchitect && currentArchitect.id !== input.toAgentId) {
        this.repo.updateAgent(currentArchitect.id, {
          role: 'idle',
          status: input.markFromRateLimited ? 'rate_limited' : currentArchitect.status,
        });
      }

      this.repo.updateAgent(input.toAgentId, {
        role: 'architect',
        status: 'ready',
        lastError: null,
      });

      const summaryLines = [
        `Relevo de Arquitecto: ${packet.fromAgentName} -> ${packet.toAgentName}`,
        `Motivo: ${packet.reason}`,
        `Sesiones Dev preservadas: ${packet.devSessions.length}`,
      ];

      const message = this.repo.createMessage({
        workspaceId: input.workspaceId,
        fromId: packet.fromAgentId,
        toId: packet.toAgentId,
        type: 'handoff',
        content: summaryLines.join('\n'),
        metadataJson: JSON.stringify(packet),
      });

      this.repo.db.exec('COMMIT');
      return { packet, message };
    } catch (err) {
      this.repo.db.exec('ROLLBACK');
      throw err;
    }
  }

  formatBriefingPrompt(packet: HandoffPacket): string {
    const devLines =
      packet.devSessions.length > 0
        ? packet.devSessions
            .map(
              (d) =>
                `- ${d.agentName} (id=${d.agentId}, ${d.provider}/${d.model}) | session_id=${d.externalSessionId ?? 'sin iniciar'} | branch=${d.branchName ?? 'n/a'} | worktree=${d.worktreePath ?? packet.workspacePath} | status=${d.gitStatusSummary ?? 'n/a'}`
            )
            .join('\n')
        : '- Ningún dev asignado aún.';

    const taskLines =
      packet.activeTasks.length > 0
        ? packet.activeTasks
            .map((t) => `- [${t.status}] ${t.title} (assigned=${t.assignedAgentId ?? 'unassigned'})`)
            .join('\n')
        : '- Sin tareas activas registradas.';

    const msgLines =
      packet.recentMessages.length > 0
        ? packet.recentMessages
            .slice(-10)
            .map((m) => `[${m.type}] ${m.fromId} -> ${m.toId}: ${m.content.slice(0, 260)}`)
            .join('\n')
        : '- Sin mensajes previos.';

    return [
      `[LEGION HANDOFF BRIEFING]`,
      `Acabás de asumir el rol de ARQUITECTO en el workspace "${packet.workspaceName}" (${packet.workspaceMode}: ${packet.workspacePath}).`,
      `Arquitecto anterior: ${packet.fromAgentName}. Motivo del relevo: ${packet.reason}.`,
      ``,
      `DEVS ACTIVOS (sus sesiones --resume y worktrees siguen intactos):`,
      devLines,
      ``,
      `TAREAS ACTIVAS:`,
      taskLines,
      ``,
      `ÚLTIMOS MENSAJES DEL EQUIPO:`,
      msgLines,
      ``,
      `Confirmá brevemente que asumiste la arquitectura y estás listo para continuar coordinando a los Devs sin reiniciar sus sesiones.`,
    ].join('\n');
  }
}
