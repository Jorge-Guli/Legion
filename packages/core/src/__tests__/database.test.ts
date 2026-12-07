import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';

describe('Database & LegionRepository', () => {
  it('cuentas, sesiones, sesiones de CLI y mensajes', () => {
    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);

    const ws = repo.createWorkspace({ name: 'demo', path: '/tmp/demo', mode: 'git', defaultBranch: 'main' });
    expect(repo.listWorkspaces()).toHaveLength(1);

    const claude = repo.createAgent({ id: 'claude-1', name: 'Claude 1', provider: 'claude', model: 'sonnet' });
    expect(claude).toMatchObject({ status: 'ready', hasApiKey: false });
    expect('role' in claude).toBe(false);

    const s1 = repo.createSession({ workspaceId: ws.id, accountId: claude.id });
    const s2 = repo.createSession({ workspaceId: ws.id });
    expect(s1).toMatchObject({ title: 'Sesión 1', accountId: 'claude-1', model: null, permissionMode: 'acceptEdits', busy: false });
    expect(s2.title).toBe('Sesión 2');
    expect(repo.updateSession(s2.id, { model: 'opus', permissionMode: 'plan' })).toMatchObject({ model: 'opus', permissionMode: 'plan' });

    repo.setCliSessionId(s1.id, claude.id, 'cli-1');
    repo.setCliSessionId(s1.id, claude.id, 'cli-2');
    expect(repo.getCliSessionId(s1.id, claude.id)).toBe('cli-2');
    expect(repo.getCliSessionId(s2.id, claude.id)).toBeNull();

    const m = repo.createMessage({ sessionId: s1.id, role: 'user', content: 'Hola', accountId: claude.id });
    expect(m).toMatchObject({ workspaceId: ws.id, sessionId: s1.id, role: 'user' });
    expect(repo.listMessages(s1.id)).toHaveLength(1);
    expect(repo.listMessages(s2.id)).toHaveLength(0);

    // Borrar la cuenta deja la sesión sin cuenta y conserva el historial
    repo.deleteAgent(claude.id);
    expect(repo.getSession(s1.id)?.accountId).toBeNull();
    expect(repo.listMessages(s1.id)).toHaveLength(1);

    // Borrar la sesión borra sus mensajes
    repo.deleteSession(s1.id);
    expect(repo.listMessages(s1.id)).toHaveLength(0);
    db.close();
  });
});
