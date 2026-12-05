import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';

describe('Database & LegionRepository', () => {
  it('initializes tables and handles CRUD + single-architect invariant', () => {
    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);

    const ws = repo.createWorkspace({
      name: 'demo-repo',
      path: '/tmp/demo-repo',
      mode: 'git',
      defaultBranch: 'main',
    });
    expect(ws.mode).toBe('git');
    expect(repo.listWorkspaces()).toHaveLength(1);

    const gemini = repo.createAgent({
      id: 'gemini-1',
      name: 'Gemini One',
      provider: 'antigravity',
      model: 'gemini-3-pro',
      role: 'architect',
    });
    const claude1 = repo.createAgent({
      id: 'claude-1',
      name: 'Claude 1',
      provider: 'claude',
      model: 'sonnet',
      configDir: 'C:/Users/test/.claude',
      role: 'dev',
    });
    expect(repo.getActiveArchitect()?.id).toBe(gemini.id);

    // Promoting claude1 to architect demotes gemini automatically
    repo.updateAgent(claude1.id, { role: 'architect' });
    expect(repo.getActiveArchitect()?.id).toBe(claude1.id);
    expect(repo.getAgent(gemini.id)?.role).toBe('idle');

    // Sessions, tasks, messages, locks
    const session = repo.upsertSession({
      workspaceId: ws.id,
      agentId: claude1.id,
      externalSessionId: 'sess-abc',
      worktreePath: '/tmp/demo-repo/.legion-wt/claude-1',
      branchName: 'legion/claude-1',
    });
    expect(session.externalSessionId).toBe('sess-abc');

    const task = repo.createTask({
      workspaceId: ws.id,
      title: 'Implement auth',
      assignedAgentId: claude1.id,
    });
    expect(task.status).toBe('todo');

    const msg = repo.createMessage({
      workspaceId: ws.id,
      fromId: 'human',
      toId: claude1.id,
      type: 'chat',
      content: 'Hola equipo',
    });
    expect(msg.content).toBe('Hola equipo');
    expect(repo.listMessages(ws.id)).toHaveLength(1);

    db.close();
  });
});
