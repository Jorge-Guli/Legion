import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { SecretBox } from '../security/crypto.js';
import type {
  AgentProfile,
  AgentProvider,
  AgentStatus,
  ChatSession,
  ChildStatus,
  EndpointPreset,
  Message,
  MessageOrigin,
  MessageRole,
  PermissionMode,
  ApprovalRequest,
  Workspace,
  WorkspaceMode,
} from '@legion/shared';

function nowIso(): string {
  return new Date().toISOString();
}

function parseDirs(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? '[]'));
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === 'string') : [];
  } catch {
    return [];
  }
}

const isSealed = (value: string) => /^v1:[^:]+:[^:]+:[^:]+$/.test(value);

function rowToWorkspace(row: Record<string, unknown>): Workspace {
  return {
    id: String(row.id),
    name: String(row.name),
    path: String(row.path),
    mode: row.mode as WorkspaceMode,
    defaultBranch: String(row.default_branch),
    extraDirs: parseDirs(row.extra_dirs),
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
    status: row.status as AgentStatus,
    lastError: row.last_error === null ? null : String(row.last_error),
    favorite: Number(row.favorite ?? 0) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToChatSession(row: Record<string, unknown>, busy: boolean): ChatSession {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    accountId: row.account_id === null ? null : String(row.account_id),
    model: row.model === null ? null : String(row.model),
    permissionMode: row.permission_mode as PermissionMode,
    parentSessionId: row.parent_session_id == null ? null : String(row.parent_session_id),
    childTask: row.child_task == null ? null : String(row.child_task),
    childStatus: row.child_status == null ? null : (String(row.child_status) as ChildStatus),
    busy,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToMessage(row: Record<string, unknown>): Message {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    workspaceId: String(row.workspace_id),
    role: row.role as MessageRole,
    accountId: row.account_id === null || row.account_id === undefined ? null : String(row.account_id),
    model: row.model === null || row.model === undefined ? null : String(row.model),
    content: String(row.content),
    approval: parseApproval(row.approval),
    origin: row.origin == null ? null : (String(row.origin) as MessageOrigin),
    createdAt: String(row.created_at),
  };
}

function parseApproval(value: unknown): ApprovalRequest | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    return JSON.parse(value) as ApprovalRequest;
  } catch {
    return null;
  }
}

export class LegionRepository {
  constructor(
    public readonly db: DatabaseSync,
    private readonly secretBox: SecretBox = new SecretBox()
  ) {}

  private sealKey(key: string | null | undefined): string | null {
    return key ? this.secretBox.encrypt(key) : null;
  }

  /** Cifra las claves que versiones anteriores guardaron en texto plano. */
  encryptPlainApiKeys(): number {
    const rows = this.db.prepare("SELECT id, api_key FROM agents WHERE api_key IS NOT NULL AND api_key != ''").all() as Array<{
      id: string;
      api_key: string;
    }>;
    const plain = rows.filter((r) => !isSealed(String(r.api_key)));
    if (plain.length === 0) return 0;
    const update = this.db.prepare('UPDATE agents SET api_key = ? WHERE id = ?');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of plain) update.run(this.secretBox.encrypt(String(r.api_key)), r.id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return plain.length;
  }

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

  setWorkspaceGit(id: string, mode: WorkspaceMode, defaultBranch: string): Workspace | null {
    this.db
      .prepare('UPDATE workspaces SET mode = ?, default_branch = ?, updated_at = ? WHERE id = ?')
      .run(mode, defaultBranch, nowIso(), id);
    return this.getWorkspace(id);
  }

  setWorkspacePath(id: string, path: string): Workspace | null {
    this.db.prepare('UPDATE workspaces SET path = ?, updated_at = ? WHERE id = ?').run(path, nowIso(), id);
    return this.getWorkspace(id);
  }

  setWorkspaceExtraDirs(id: string, dirs: string[]): Workspace | null {
    const unique = [...new Set(dirs.map((d) => d.trim()).filter(Boolean))];
    this.db.prepare('UPDATE workspaces SET extra_dirs = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(unique), nowIso(), id);
    return this.getWorkspace(id);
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
    const stored = String(row.api_key);
    if (!isSealed(stored)) return stored;
    try {
      return this.secretBox.decrypt(stored);
    } catch {
      return null;
    }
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
    status?: AgentStatus;
  }): AgentProfile {
    const now = nowIso();
    const id = input.id ?? randomUUID();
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
        this.sealKey(input.apiKey),
        input.endpointPreset ?? null,
        'idle',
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
      status: AgentStatus;
      lastError: string | null;
      favorite: boolean;
    }>
  ): AgentProfile | null {
    const existing = this.getAgent(id);
    if (!existing) return null;

    const now = nowIso();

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
      values.push(this.sealKey(patch.apiKey));
    }
    if (patch.endpointPreset !== undefined) {
      fields.push('endpoint_preset = ?');
      values.push(patch.endpointPreset);
    }
    if (patch.status !== undefined) {
      fields.push('status = ?');
      values.push(patch.status);
    }
    if (patch.lastError !== undefined) {
      fields.push('last_error = ?');
      values.push(patch.lastError);
    }
    if (patch.favorite !== undefined) {
      fields.push('favorite = ?');
      values.push(patch.favorite ? 1 : 0);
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

  // --- Sesiones (conversaciones de un proyecto) ---
  /** Sesiones con un turno en curso; lo mantiene el servicio de sesiones. */
  readonly busySessions = new Set<string>();

  private toSession(row: Record<string, unknown>): ChatSession {
    return rowToChatSession(row, this.busySessions.has(String(row.id)));
  }

  listSessions(workspaceId: string): ChatSession[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_sessions WHERE workspace_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(workspaceId) as Record<string, unknown>[];
    return rows.map((r) => this.toSession(r));
  }

  /** Sesiones de todos los proyectos, la más reciente primero. */
  listAllSessions(): ChatSession[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_sessions ORDER BY updated_at DESC, rowid DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.toSession(r));
  }

  getSession(id: string): ChatSession | null {
    const row = this.db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.toSession(row) : null;
  }

  createSession(input: {
    workspaceId: string;
    title?: string;
    accountId?: string | null;
    model?: string | null;
    permissionMode?: PermissionMode;
    parentSessionId?: string | null;
    childTask?: string | null;
    childStatus?: ChildStatus | null;
  }): ChatSession {
    const id = randomUUID();
    const now = nowIso();
    const count = (
      this.db.prepare('SELECT COUNT(*) AS n FROM chat_sessions WHERE workspace_id = ?').get(input.workspaceId) as { n: number }
    ).n;
    this.db
      .prepare(
        'INSERT INTO chat_sessions (id, workspace_id, title, account_id, model, permission_mode, parent_session_id, child_task, child_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        id,
        input.workspaceId,
        input.title?.trim() || `Sesión ${Number(count) + 1}`,
        input.accountId ?? null,
        input.model ?? null,
        input.permissionMode ?? 'auto',
        input.parentSessionId ?? null,
        input.childTask ?? null,
        input.childStatus ?? null,
        now,
        now
      );
    return this.getSession(id)!;
  }

  updateSession(
    id: string,
    patch: { title?: string; accountId?: string | null; model?: string | null; permissionMode?: PermissionMode }
  ): ChatSession | null {
    const fields: string[] = [];
    const values: SQLInputValue[] = [];
    if (patch.title !== undefined) {
      fields.push('title = ?');
      values.push(patch.title);
    }
    if (patch.accountId !== undefined) {
      fields.push('account_id = ?');
      values.push(patch.accountId);
    }
    if (patch.model !== undefined) {
      fields.push('model = ?');
      values.push(patch.model);
    }
    if (patch.permissionMode !== undefined) {
      fields.push('permission_mode = ?');
      values.push(patch.permissionMode);
    }
    if (fields.length > 0) {
      fields.push('updated_at = ?');
      values.push(nowIso(), id);
      this.db.prepare(`UPDATE chat_sessions SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    }
    return this.getSession(id);
  }

  setChildStatus(id: string, status: ChildStatus): ChatSession | null {
    this.db.prepare('UPDATE chat_sessions SET child_status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
    return this.getSession(id);
  }

  /** Hijas de una sesión, en orden de creación. */
  listChildSessions(parentId: string): ChatSession[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_sessions WHERE parent_session_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(parentId) as Record<string, unknown>[];
    return rows.map((r) => this.toSession(r));
  }

  deleteSession(id: string): boolean {
    return this.db.prepare('DELETE FROM chat_sessions WHERE id = ?').run(id).changes > 0;
  }

  /**
   * Pasa las sesiones a otro proyecto y olvida sus sesiones de los CLIs: cada CLI guarda las suyas por carpeta
   * (Claude por proyecto, Qwen solo retoma con el cwd exacto), así que en la carpeta nueva arrancan de cero.
   */
  moveSessions(ids: string[], workspaceId: string): void {
    const now = nowIso();
    const move = this.db.prepare('UPDATE chat_sessions SET workspace_id = ?, updated_at = ? WHERE id = ?');
    const forget = this.db.prepare('DELETE FROM cli_sessions WHERE session_id = ?');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) {
        move.run(workspaceId, now, id);
        forget.run(id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Id de sesión del CLI de esta cuenta dentro de la conversación (para retomarla). */
  getCliSessionId(sessionId: string, accountId: string): string | null {
    const row = this.db
      .prepare('SELECT external_session_id FROM cli_sessions WHERE session_id = ? AND account_id = ?')
      .get(sessionId, accountId) as { external_session_id: string | null } | undefined;
    return row?.external_session_id ?? null;
  }

  setCliSessionId(sessionId: string, accountId: string, externalSessionId: string | null): void {
    this.db
      .prepare(
        `INSERT INTO cli_sessions (session_id, account_id, external_session_id, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id, account_id) DO UPDATE SET external_session_id = excluded.external_session_id, updated_at = excluded.updated_at`
      )
      .run(sessionId, accountId, externalSessionId, nowIso());
  }

  // --- Mensajes ---
  /** Mensajes de una sesión, en orden. `limit` toma los más recientes. */
  listMessages(sessionId: string, opts?: { limit?: number }): Message[] {
    const limit = opts?.limit ?? 2000;
    const rows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT m.*, s.workspace_id, m.rowid AS _r FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
          WHERE m.session_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?
        ) ORDER BY created_at ASC, _r ASC`
      )
      .all(sessionId, limit) as Record<string, unknown>[];
    return rows.map(rowToMessage);
  }

  createMessage(input: {
    sessionId: string;
    role: MessageRole;
    content: string;
    accountId?: string | null;
    model?: string | null;
    approval?: ApprovalRequest | null;
    origin?: MessageOrigin | null;
  }): Message {
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO chat_messages (id, session_id, role, account_id, model, content, approval, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        id,
        input.sessionId,
        input.role,
        input.accountId ?? null,
        input.model ?? null,
        input.content,
        input.approval ? JSON.stringify(input.approval) : null,
        input.origin ?? null,
        nowIso()
      );
    return this.getMessage(id)!;
  }

  getMessage(id: string): Message | null {
    const row = this.db
      .prepare('SELECT m.*, s.workspace_id FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id WHERE m.id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? rowToMessage(row) : null;
  }

  setApprovalStatus(id: string, status: ApprovalRequest['status'], answers?: Record<string, string>): Message | null {
    const message = this.getMessage(id);
    if (!message?.approval) return null;
    const approval: ApprovalRequest = { ...message.approval, status, ...(answers ? { answers } : {}) };
    this.db.prepare('UPDATE chat_messages SET approval = ? WHERE id = ?').run(JSON.stringify(approval), id);
    return this.getMessage(id);
  }
}
