import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';
import { FileLockService } from '../services/file-lock-service.js';

describe('FileLockService', () => {
  it('acquires, detects conflicts, prunes expired locks, and releases', () => {
    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const locks = new FileLockService(repo);

    const ws = repo.createWorkspace({ name: 'notes', path: 'C:/notes', mode: 'folder' });
    repo.createAgent({ id: 'dev-1', name: 'Dev 1', provider: 'claude', model: 'sonnet', role: 'dev' });
    repo.createAgent({ id: 'dev-2', name: 'Dev 2', provider: 'claude', model: 'sonnet', role: 'dev' });

    const r1 = locks.acquireLock({ workspaceId: ws.id, filePath: 'docs\\plan.md', agentId: 'dev-1', reason: 'Drafting' });
    expect(r1.acquired).toBe(true);
    expect(r1.lock.filePath).toBe('docs/plan.md');

    const r2 = locks.acquireLock({ workspaceId: ws.id, filePath: 'docs/plan.md', agentId: 'dev-2' });
    expect(r2.acquired).toBe(false);
    expect(r2.conflictWith).toBe('dev-1');

    // Wrong agent cannot release dev-1's lock
    expect(locks.releaseLock(ws.id, 'docs/plan.md', 'dev-2')).toBe(false);
    expect(locks.releaseLock(ws.id, 'docs/plan.md', 'dev-1')).toBe(true);

    // After release, dev-2 can acquire
    const r3 = locks.acquireLock({ workspaceId: ws.id, filePath: 'docs/plan.md', agentId: 'dev-2' });
    expect(r3.acquired).toBe(true);

    // Expired lock is auto-pruned
    repo.upsertLock({
      workspaceId: ws.id,
      filePath: 'docs/expired.md',
      agentId: 'dev-1',
      reason: 'Old',
      expiresAt: new Date(Date.now() - 10_000).toISOString(),
    });
    const r4 = locks.acquireLock({ workspaceId: ws.id, filePath: 'docs/expired.md', agentId: 'dev-2' });
    expect(r4.acquired).toBe(true);

    db.close();
  });
});
