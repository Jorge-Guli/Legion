import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  AgentProfile,
  AgentProvider,
  AgentRole,
  AgentStatus,
  EndpointPreset,
  FileLock,
  Message,
  Thread,
  MessageType,
  Session,
  Task,
  TaskStatus,
  Workspace,
  WorkspaceMode,
} from '@legion/shared';

function nowIso(): string {
  return new Date().toISOString();
}

function rowToWorkspace(row: Record<string, unknown>): Workspace {
  return {
    id: String(row.id),
    name: String(row.name),
    path: String(row.path),
    mode: row.mode as WorkspaceMode,
    defaultBranch: String(row.default_branch),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToAgent(row: Record<string, unknown>): AgentProfile {
  return {
    id: String(row.id),
    name: String(row.name),
    provider: row.provider as AgentProvider,
    model: String(row.model),
    configDir: row.config_dir === null ? null : String(row.config_dir),
    baseUrl: row.base_url === null || row.base_url === undefined ? null : String(row.base_url),
    hasApiKey: Boolean(row.api_key),
    endpointPreset:
      row.endpoint_preset === null || row.endpoint_preset === undefined
        ? null
        : (String(row.endpoint_preset) as EndpointPreset),
    role: row.role as AgentRole,
    status: row.status as AgentStatus,
    lastError: row.last_error === null ? null : String(row.last_error),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToSession(row: Record<string, unknown>): Session {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    agentId: String(row.agent_id),
    externalSessionId: row.external_session_id === null ? null : String(row.external_session_id),
    worktreePath: row.worktree_path === null ? null : String(row.worktree_path),
    branchName: row.branch_name === null ? null : String(row.branch_name),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToMessage(row: Record<string, unknown>): Message {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    threadId: row.thread_id === null || row.thread_id === undefined ? null : String(row.thread_id),
    fromId: String(row.from_id),
    toId: String(row.to_id),
    type: row.type as MessageType,
    content: String(row.content),
    metadataJson: row.metadata_json === null ? null : String(row.metadata_json),
    createdAt: String(row.created_at),
  };
}

function rowToThread(row: Record<string, unknown>): Thread {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    createdAt: String(row.created_at),
  };
}

function rowToTask(row: Record<string, unknown>): Task {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    description: String(row.description),
    assignedAgentId: row.assigned_agent_id === null ? null : String(row.assigned_agent_id),
    status: row.status as TaskStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToLock(row: Record<string, unknown>): FileLock {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    filePath: String(row.file_path),
    agentId: String(row.agent_id),
    reason: String(row.reason),
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
  };
}

export class LegionRepository {
  constructor(public readonly db: DatabaseSync) {}

  // --- Workspaces ---
  listWorkspaces(): Workspace[] {
    const rows = this.db.prepare('SELECT * FROM workspaces ORDER BY created_at DESC').all() as Record<string, unknown>[];
    return rows.map(rowToWorkspace);
  }

  getWorkspace(id: string): Workspace | null {
    const row = this.db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToWorkspace(row) : null;
  }

  getWorkspaceByPath(path: string): Workspace | null {
    const row = this.db.prepare('SELECT * FROM workspaces WHERE path = ?').get(path) as Record<string, unknown> | undefined;
    return row ? rowToWorkspace(row) : null;
  }

  createWorkspace(input: { id?: string; name: string; path: string; mode: WorkspaceMode; defaultBranch?: string }): Workspace {
    const now = nowIso();
    const id = input.id ?? randomUUID();
    const defaultBranch = input.defaultBranch ?? 'main';
    this.db
      .prepare(
        'INSERT INTO workspaces (id, name, path, mode, default_branch, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.name, input.path, input.mode, defaultBranch, now, now);
    return this.getWorkspace(id)!;
  }

  deleteWorkspace(id: string): boolean {
    const res = this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // --- Agents ---
  listAgents(): AgentProfile[] {
    const rows = this.db.prepare('SELECT * FROM agents ORDER BY created_at ASC').all() as Record<string, unknown>[];
    return rows.map(rowToAgent);
  }

  getAgent(id: string): AgentProfile | null {
    const row = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToAgent(row) : null;
  }

  getAgentApiKey(id: string): string | null {
    const row = this.db.prepare('SELECT api_key FROM agents WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row || row.api_key === null || row.api_key === undefined || row.api_key === '') {
      return null;
    }
    return String(row.api_key);
  }

  getActiveArchitect(): AgentProfile | null {
    const row = this.db
      .prepare("SELECT * FROM agents WHERE role = 'architect' ORDER BY updated_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    return row ? rowToAgent(row) : null;
  }

  createAgent(input: {
    id?: string;
    name: string;
    provider: AgentProvider;
    model: string;
    configDir?: string | null;
    baseUrl?: string | null;
    apiKey?: string | null;
    endpointPreset?: EndpointPreset | null;
    role?: AgentRole;
    status?: AgentStatus;
  }): AgentProfile {
    const now = nowIso();
    const id = input.id ?? randomUUID();
    const role = input.role ?? 'dev';
    if (role === 'architect') {
      // Ensure single active architect invariant
      this.db.prepare("UPDATE agents SET role = 'idle', updated_at = ? WHERE role = 'architect'").run(now);
    }
    this.db
      .prepare(
        'INSERT INTO agents (id, name, provider, model, config_dir, base_url, api_key, endpoint_preset, role, status, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)'
      )
      .run(
        id,
        input.name,
        input.provider,
        input.model,
        input.configDir ?? null,
        input.baseUrl ?? null,
        input.apiKey || null,
        input.endpointPreset ?? null,
        role,
        input.status ?? 'ready',
        now,
        now
      );
    return this.getAgent(id)!;
  }

  updateAgent(
    id: string,
    patch: Partial<{
      name: string;
      model: string;
      configDir: string | null;
      baseUrl: string | null;
      apiKey: string | null;
      endpointPreset: EndpointPreset | null;
      role: AgentRole;
      status: AgentStatus;
      lastError: string | null;
    }>
  ): AgentProfile | null {
    const existing = this.getAgent(id);
    if (!existing) return null;

    const now = nowIso();
    if (patch.role === 'architect') {
      this.db.prepare("UPDATE agents SET role = 'idle', updated_at = ? WHERE role = 'architect' AND id != ?").run(now, id);
    }

    const fields: string[] = [];
    const values: SQLInputValue[] = [];
    if (patch.name !== undefined) {
      fields.push('name = ?');
      values.push(patch.name);
    }
    if (patch.model !== undefined) {
      fields.push('model = ?');
      values.push(patch.model);
    }
    if (patch.configDir !== undefined) {
      fields.push('config_dir = ?');
      values.push(patch.configDir);
    }
    if (patch.baseUrl !== undefined) {
      fields.push('base_url = ?');
      values.push(patch.baseUrl);
    }
    if (patch.apiKey !== undefined) {
      fields.push('api_key = ?');
      values.push(patch.apiKey || null);
    }
    if (patch.endpointPreset !== undefined) {
      fields.push('endpoint_preset = ?');
      values.push(patch.endpointPreset);
    }
    if (patch.role !== undefined) {
      fields.push('role = ?');
      values.push(patch.role);
    }
    if (patch.status !== undefined) {
      fields.push('status = ?');
      values.push(patch.status);
    }
    if (patch.lastError !== undefined) {
      fields.push('last_error = ?');
      values.push(patch.lastError);
    }

    fields.push('updated_at = ?');
    values.push(now);
    values.push(id);

    this.db.prepare(`UPDATE agents SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.getAgent(id);
  }

  deleteAgent(id: string): boolean {
    const res = this.db.prepare('DELETE FROM agents WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // --- Sessions ---
  getSession(workspaceId: string, agentId: string): Session | null {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE workspace_id = ? AND agent_id = ?')
      .get(workspaceId, agentId) as Record<string, unknown> | undefined;
    return row ? rowToSession(row) : null;
  }

  listSessionsByWorkspace(workspaceId: string): Session[] {
    const rows = this.db
      .prepare('SELECT * FROM sessions WHERE workspace_id = ? ORDER BY created_at ASC')
      .all(workspaceId) as Record<string, unknown>[];
    return rows.map(rowToSession);
  }

  upsertSession(input: {
    workspaceId: string;
    agentId: string;
    externalSessionId?: string | null;
    worktreePath?: string | null;
    branchName?: string | null;
  }): Session {
    const existing = this.getSession(input.workspaceId, input.agentId);
    const now = nowIso();
    if (!existing) {
      const id = randomUUID();
      this.db
        .prepare(
          'INSERT INTO sessions (id, workspace_id, agent_id, external_session_id, worktree_path, branch_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          id,
          input.workspaceId,
          input.agentId,
          input.externalSessionId ?? null,
          input.worktreePath ?? null,
          input.branchName ?? null,
          now,
          now
        );
      return this.getSession(input.workspaceId, input.agentId)!;
    }

    const externalSessionId =
      input.externalSessionId !== undefined ? input.externalSessionId : existing.externalSessionId;
    const worktreePath = input.worktreePath !== undefined ? input.worktreePath : existing.worktreePath;
    const branchName = input.branchName !== undefined ? input.branchName : existing.branchName;

    this.db
      .prepare(
        'UPDATE sessions SET external_session_id = ?, worktree_path = ?, branch_name = ?, updated_at = ? WHERE id = ?'
      )
      .run(externalSessionId, worktreePath, branchName, now, existing.id);
    return this.getSession(input.workspaceId, input.agentId)!;
  }

  // --- Messages ---
  listMessages(
    workspaceId: string,
    opts?: { limit?: number; toId?: string; types?: MessageType[]; threadId?: string }
  ): Message[] {
    this.ensureDefaultThread(workspaceId);
    const conditions = ['workspace_id = ?'];
    const params: SQLInputValue[] = [workspaceId];

    if (opts?.threadId) {
      conditions.push('thread_id = ?');
      params.push(opts.threadId);
    }

    if (opts?.toId) {
      conditions.push('(to_id = ? OR to_id = ?)');
      params.push(opts.toId, 'all');
    }
    if (opts?.types && opts.types.length > 0) {
      conditions.push(`type IN (${opts.types.map(() => '?').join(', ')})`);
      params.push(...opts.types);
    }

    const limit = opts?.limit ?? 200;
    const sql = `SELECT * FROM (
      SELECT *, rowid AS _r FROM messages WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT ?
    ) ORDER BY created_at ASC, _r ASC`;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map(rowToMessage);
  }

  createMessage(input: {
    workspaceId: string;
    threadId?: string | null;
    fromId: string;
    toId: string;
    type: MessageType;
    content: string;
    metadataJson?: string | null;
  }): Message {
    const id = randomUUID();
    const now = nowIso();
    const threadId = input.threadId ?? this.ensureDefaultThread(input.workspaceId).id;
    this.db
      .prepare(
        'INSERT INTO messages (id, workspace_id, thread_id, from_id, to_id, type, content, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.workspaceId, threadId, input.fromId, input.toId, input.type, input.content, input.metadataJson ?? null, now);
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Record<string, unknown>;
    return rowToMessage(row);
  }

  // --- Threads ---
  /** Hilo General del proyecto (el más antiguo). Lo crea si falta y le asigna los mensajes sin hilo. */
  ensureDefaultThread(workspaceId: string): Thread {
    let row = this.db
      .prepare('SELECT * FROM threads WHERE workspace_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 1')
      .get(workspaceId) as Record<string, unknown> | undefined;
    if (!row) {
      const id = randomUUID();
      this.db
        .prepare('INSERT INTO threads (id, workspace_id, title, created_at) VALUES (?, ?, ?, ?)')
        .run(id, workspaceId, 'General', nowIso());
      row = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(id) as Record<string, unknown>;
    }
    this.db
      .prepare('UPDATE messages SET thread_id = ? WHERE workspace_id = ? AND thread_id IS NULL')
      .run(String(row.id), workspaceId);
    return rowToThread(row);
  }

  listThreads(workspaceId: string): Thread[] {
    this.ensureDefaultThread(workspaceId);
    const rows = this.db
      .prepare('SELECT * FROM threads WHERE workspace_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(workspaceId) as Record<string, unknown>[];
    return rows.map(rowToThread);
  }

  getThread(id: string): Thread | null {
    const row = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToThread(row) : null;
  }

  createThread(workspaceId: string, title: string): Thread {
    this.ensureDefaultThread(workspaceId);
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO threads (id, workspace_id, title, created_at) VALUES (?, ?, ?, ?)')
      .run(id, workspaceId, title, nowIso());
    return this.getThread(id)!;
  }

  renameThread(id: string, title: string): Thread | null {
    this.db.prepare('UPDATE threads SET title = ? WHERE id = ?').run(title, id);
    return this.getThread(id);
  }

  /** Borra un hilo y sus mensajes y sesiones. El hilo General no se puede borrar. */
  deleteThread(id: string): boolean {
    const thread = this.getThread(id);
    if (!thread) return false;
    if (this.ensureDefaultThread(thread.workspaceId).id === id) {
      throw new Error('Cannot delete the General thread');
    }
    this.db.prepare('DELETE FROM messages WHERE thread_id = ?').run(id);
    this.db.prepare('DELETE FROM thread_sessions WHERE thread_id = ?').run(id);
    this.db.prepare('DELETE FROM threads WHERE id = ?').run(id);
    return true;
  }

  getThreadSession(
    threadId: string,
    specialistId: string
  ): { externalSessionId: string | null; worktreePath: string | null; branchName: string | null } | null {
    const row = this.db
      .prepare('SELECT * FROM thread_sessions WHERE thread_id = ? AND specialist_id = ?')
      .get(threadId, specialistId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      externalSessionId: row.external_session_id === null ? null : String(row.external_session_id),
      worktreePath: row.worktree_path === null ? null : String(row.worktree_path),
      branchName: row.branch_name === null ? null : String(row.branch_name),
    };
  }

  upsertThreadSession(input: {
    threadId: string;
    specialistId: string;
    externalSessionId: string | null;
    worktreePath: string | null;
    branchName: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO thread_sessions (thread_id, specialist_id, external_session_id, worktree_path, branch_name, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(thread_id, specialist_id) DO UPDATE SET
           external_session_id = excluded.external_session_id,
           worktree_path = excluded.worktree_path,
           branch_name = excluded.branch_name,
           updated_at = excluded.updated_at`
      )
      .run(input.threadId, input.specialistId, input.externalSessionId, input.worktreePath, input.branchName, nowIso());
  }

  /** Olvida la sesión de un agente en todos los hilos (al cambiarle la cuenta). */
  clearThreadSessionsForSpecialist(specialistId: string): void {
    this.db.prepare('UPDATE thread_sessions SET external_session_id = NULL WHERE specialist_id = ?').run(specialistId);
  }

  // --- Tasks ---
  listTasks(workspaceId: string): Task[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(workspaceId) as Record<string, unknown>[];
    return rows.map(rowToTask);
  }

  getTask(id: string): Task | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToTask(row) : null;
  }

  createTask(input: {
    workspaceId: string;
    title: string;
    description?: string;
    assignedAgentId?: string | null;
    status?: TaskStatus;
  }): Task {
    const id = randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        'INSERT INTO tasks (id, workspace_id, title, description, assigned_agent_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        id,
        input.workspaceId,
        input.title,
        input.description ?? '',
        input.assignedAgentId ?? null,
        input.status ?? 'todo',
        now,
        now
      );
    return this.getTask(id)!;
  }

  updateTask(
    id: string,
    patch: Partial<{ title: string; description: string; assignedAgentId: string | null; status: TaskStatus }>
  ): Task | null {
    const existing = this.getTask(id);
    if (!existing) return null;
    const now = nowIso();
    this.db
      .prepare(
        'UPDATE tasks SET title = ?, description = ?, assigned_agent_id = ?, status = ?, updated_at = ? WHERE id = ?'
      )
      .run(
        patch.title ?? existing.title,
        patch.description ?? existing.description,
        patch.assignedAgentId !== undefined ? patch.assignedAgentId : existing.assignedAgentId,
        patch.status ?? existing.status,
        now,
        id
      );
    return this.getTask(id);
  }

  // --- File Locks ---
  pruneExpiredLocks(workspaceId?: string): number {
    const now = nowIso();
    if (workspaceId) {
      return Number(
        this.db.prepare('DELETE FROM file_locks WHERE workspace_id = ? AND expires_at <= ?').run(workspaceId, now).changes
      );
    }
    return Number(this.db.prepare('DELETE FROM file_locks WHERE expires_at <= ?').run(now).changes);
  }

  listLocks(workspaceId: string): FileLock[] {
    this.pruneExpiredLocks(workspaceId);
    const rows = this.db
      .prepare('SELECT * FROM file_locks WHERE workspace_id = ? ORDER BY created_at ASC')
      .all(workspaceId) as Record<string, unknown>[];
    return rows.map(rowToLock);
  }

  getLock(workspaceId: string, filePath: string): FileLock | null {
    this.pruneExpiredLocks(workspaceId);
    const row = this.db
      .prepare('SELECT * FROM file_locks WHERE workspace_id = ? AND file_path = ?')
      .get(workspaceId, filePath) as Record<string, unknown> | undefined;
    return row ? rowToLock(row) : null;
  }

  upsertLock(input: {
    workspaceId: string;
    filePath: string;
    agentId: string;
    reason: string;
    expiresAt: string;
  }): FileLock {
    const existing = this.getLock(input.workspaceId, input.filePath);
    const now = nowIso();
    if (!existing) {
      const id = randomUUID();
      this.db
        .prepare(
          'INSERT INTO file_locks (id, workspace_id, file_path, agent_id, reason, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(id, input.workspaceId, input.filePath, input.agentId, input.reason, input.expiresAt, now);
      return this.getLock(input.workspaceId, input.filePath)!;
    }
    this.db
      .prepare('UPDATE file_locks SET agent_id = ?, reason = ?, expires_at = ? WHERE id = ?')
      .run(input.agentId, input.reason, input.expiresAt, existing.id);
    return this.getLock(input.workspaceId, input.filePath)!;
  }

  deleteLock(workspaceId: string, filePath: string, agentId?: string): boolean {
    if (agentId) {
      const res = this.db
        .prepare('DELETE FROM file_locks WHERE workspace_id = ? AND file_path = ? AND agent_id = ?')
        .run(workspaceId, filePath, agentId);
      return res.changes > 0;
    }
    const res = this.db
      .prepare('DELETE FROM file_locks WHERE workspace_id = ? AND file_path = ?')
      .run(workspaceId, filePath);
    return res.changes > 0;
  }
}
