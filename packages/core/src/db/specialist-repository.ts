import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { Specialist, SpecialistPermissionMode, SpecialistSession } from '@legion/shared';

function nowIso(): string {
  return new Date().toISOString();
}

function rowToSpecialist(row: Record<string, unknown>): Specialist {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    description: String(row.description),
    systemPrompt: String(row.system_prompt),
    accountId: String(row.account_id),
    modelOverride: row.model_override === null ? null : String(row.model_override),
    permissionMode: row.permission_mode as SpecialistPermissionMode,
    useWorktree: Number(row.use_worktree) === 1,
    isPrimary: Number(row.is_primary) === 1,
    workspaceId: row.workspace_id === null || row.workspace_id === undefined ? null : String(row.workspace_id),
    enabled: Number(row.enabled) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToSpecialistSession(row: Record<string, unknown>): SpecialistSession {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    specialistId: String(row.specialist_id),
    externalSessionId: row.external_session_id === null ? null : String(row.external_session_id),
    worktreePath: row.worktree_path === null ? null : String(row.worktree_path),
    branchName: row.branch_name === null ? null : String(row.branch_name),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SpecialistRepository {
  constructor(public readonly db: DatabaseSync) {}

  list(): Specialist[] {
    const rows = this.db
      .prepare('SELECT * FROM specialists ORDER BY is_primary DESC, created_at ASC')
      .all() as Record<string, unknown>[];
    return rows.map(rowToSpecialist);
  }

  get(id: string): Specialist | null {
    const row = this.db.prepare('SELECT * FROM specialists WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToSpecialist(row) : null;
  }

  getBySlug(slug: string): Specialist | null {
    const row = this.db.prepare('SELECT * FROM specialists WHERE slug = ?').get(slug) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToSpecialist(row) : null;
  }

  getPrimary(): Specialist | null {
    const row = this.db
      .prepare('SELECT * FROM specialists WHERE is_primary = 1 AND enabled = 1 ORDER BY updated_at DESC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    return row ? rowToSpecialist(row) : null;
  }

  /** Slug único a partir de un nombre: `mi-agente-a1b2`. */
  uniqueSlug(name: string): string {
    const base =
      name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 36) || 'agente';
    for (;;) {
      const slug = `${base}-${randomUUID().slice(0, 4)}`;
      if (!this.getBySlug(slug)) return slug;
    }
  }

  create(input: {
    id?: string;
    slug?: string;
    name: string;
    description?: string;
    systemPrompt?: string;
    accountId: string;
    modelOverride?: string | null;
    permissionMode?: SpecialistPermissionMode;
    useWorktree?: boolean;
    isPrimary?: boolean;
    workspaceId?: string | null;
    enabled?: boolean;
  }): Specialist {
    const id = input.id ?? randomUUID();
    const slug = input.slug ?? this.uniqueSlug(input.name);
    const now = nowIso();
    const isPrimary = input.isPrimary === true;
    if (isPrimary) {
      this.db.prepare('UPDATE specialists SET is_primary = 0, updated_at = ? WHERE is_primary = 1').run(now);
    }

    this.db
      .prepare(
        `INSERT INTO specialists (
          id, slug, name, description, system_prompt, account_id, model_override,
          permission_mode, use_worktree, is_primary, workspace_id, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        slug,
        input.name,
        input.description ?? '',
        input.systemPrompt ?? '',
        input.accountId,
        input.modelOverride ?? null,
        input.permissionMode ?? 'acceptEdits',
        input.useWorktree ? 1 : 0,
        isPrimary ? 1 : 0,
        input.workspaceId ?? null,
        input.enabled === false ? 0 : 1,
        now,
        now
      );
    return this.get(id)!;
  }

  update(
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      systemPrompt: string;
      accountId: string;
      modelOverride: string | null;
      permissionMode: SpecialistPermissionMode;
      useWorktree: boolean;
      enabled: boolean;
    }>
  ): Specialist | null {
    const existing = this.get(id);
    if (!existing) return null;

    const fields: string[] = [];
    const values: SQLInputValue[] = [];
    if (patch.name !== undefined) {
      fields.push('name = ?');
      values.push(patch.name);
    }
    if (patch.description !== undefined) {
      fields.push('description = ?');
      values.push(patch.description);
    }
    if (patch.systemPrompt !== undefined) {
      fields.push('system_prompt = ?');
      values.push(patch.systemPrompt);
    }
    if (patch.accountId !== undefined) {
      fields.push('account_id = ?');
      values.push(patch.accountId);
    }
    if (patch.modelOverride !== undefined) {
      fields.push('model_override = ?');
      values.push(patch.modelOverride);
    }
    if (patch.permissionMode !== undefined) {
      fields.push('permission_mode = ?');
      values.push(patch.permissionMode);
    }
    if (patch.useWorktree !== undefined) {
      fields.push('use_worktree = ?');
      values.push(patch.useWorktree ? 1 : 0);
    }
    if (patch.enabled !== undefined) {
      fields.push('enabled = ?');
      values.push(patch.enabled ? 1 : 0);
    }

    fields.push('updated_at = ?');
    values.push(nowIso());
    values.push(id);

    this.db.prepare(`UPDATE specialists SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.get(id);
  }

  delete(id: string): boolean {
    const existing = this.get(id);
    if (!existing) return false;
    if (existing.isPrimary) {
      throw new Error('Cannot delete primary specialist (@legion).');
    }
    const res = this.db.prepare('DELETE FROM specialists WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // --- Specialist Sessions ---
  getSession(workspaceId: string, specialistId: string): SpecialistSession | null {
    const row = this.db
      .prepare('SELECT * FROM specialist_sessions WHERE workspace_id = ? AND specialist_id = ?')
      .get(workspaceId, specialistId) as Record<string, unknown> | undefined;
    return row ? rowToSpecialistSession(row) : null;
  }

  listSessionsByWorkspace(workspaceId: string): SpecialistSession[] {
    const rows = this.db
      .prepare('SELECT * FROM specialist_sessions WHERE workspace_id = ? ORDER BY created_at ASC')
      .all(workspaceId) as Record<string, unknown>[];
    return rows.map(rowToSpecialistSession);
  }

  upsertSession(input: {
    workspaceId: string;
    specialistId: string;
    externalSessionId?: string | null;
    worktreePath?: string | null;
    branchName?: string | null;
  }): SpecialistSession {
    const existing = this.getSession(input.workspaceId, input.specialistId);
    const now = nowIso();

    if (!existing) {
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO specialist_sessions (
            id, workspace_id, specialist_id, external_session_id, worktree_path, branch_name, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.workspaceId,
          input.specialistId,
          input.externalSessionId ?? null,
          input.worktreePath ?? null,
          input.branchName ?? null,
          now,
          now
        );
      return this.getSession(input.workspaceId, input.specialistId)!;
    }

    const externalSessionId =
      input.externalSessionId !== undefined ? input.externalSessionId : existing.externalSessionId;
    const worktreePath = input.worktreePath !== undefined ? input.worktreePath : existing.worktreePath;
    const branchName = input.branchName !== undefined ? input.branchName : existing.branchName;

    this.db
      .prepare(
        'UPDATE specialist_sessions SET external_session_id = ?, worktree_path = ?, branch_name = ?, updated_at = ? WHERE id = ?'
      )
      .run(externalSessionId, worktreePath, branchName, now, existing.id);
    return this.getSession(input.workspaceId, input.specialistId)!;
  }

  clearExternalSession(workspaceId: string, specialistId: string): SpecialistSession | null {
    const existing = this.getSession(workspaceId, specialistId);
    if (!existing) return null;
    this.db
      .prepare('UPDATE specialist_sessions SET external_session_id = NULL, updated_at = ? WHERE id = ?')
      .run(nowIso(), existing.id);
    return this.getSession(workspaceId, specialistId);
  }
}
