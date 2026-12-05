import type { FileLock } from '@legion/shared';
import type { LegionRepository } from '../db/repositories.js';

export interface LockResult {
  acquired: boolean;
  lock: FileLock;
  conflictWith: string | null;
}

export class FileLockService {
  constructor(private readonly repo: LegionRepository) {}

  acquireLock(input: {
    workspaceId: string;
    filePath: string;
    agentId: string;
    reason?: string;
    ttlMinutes?: number;
  }): LockResult {
    const normalizedPath = input.filePath.replace(/\\/g, '/');
    const existing = this.repo.getLock(input.workspaceId, normalizedPath);
    if (existing && existing.agentId !== input.agentId) {
      return {
        acquired: false,
        lock: existing,
        conflictWith: existing.agentId,
      };
    }

    const ttlMs = (input.ttlMinutes ?? 15) * 60_000;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const lock = this.repo.upsertLock({
      workspaceId: input.workspaceId,
      filePath: normalizedPath,
      agentId: input.agentId,
      reason: input.reason ?? 'Editing file',
      expiresAt,
    });

    return {
      acquired: true,
      lock,
      conflictWith: null,
    };
  }

  releaseLock(workspaceId: string, filePath: string, agentId?: string): boolean {
    const normalizedPath = filePath.replace(/\\/g, '/');
    return this.repo.deleteLock(workspaceId, normalizedPath, agentId);
  }

  listLocks(workspaceId: string): FileLock[] {
    return this.repo.listLocks(workspaceId);
  }
}
