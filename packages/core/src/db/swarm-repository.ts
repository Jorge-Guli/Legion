import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  BoardMessage,
  Swarm,
  SwarmChannel,
  SwarmMember,
  SwarmMemberRole,
  SwarmMemberState,
  SwarmStatus,
  SwarmWorkspaceMode,
} from '@legion/shared';

function nowIso(): string {
  return new Date().toISOString();
}

function parseStringArray(raw: unknown, fallback: string[] = []): string[] {
  if (typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : fallback;
  } catch {
    return fallback;
  }
}

function rowToSwarm(row: Record<string, unknown>): Swarm {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    status: row.status as SwarmStatus,
    maxTurns: Number(row.max_turns),
    turnCount: Number(row.turn_count),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToChannel(row: Record<string, unknown>): SwarmChannel {
  return {
    id: String(row.id),
    swarmId: String(row.swarm_id),
    name: String(row.name),
    topic: String(row.topic),
    archived: Number(row.archived) === 1,
    createdAt: String(row.created_at),
  };
}

function rowToMember(row: Record<string, unknown>): SwarmMember {
  return {
    id: String(row.id),
    swarmId: String(row.swarm_id),
    name: String(row.name),
    agentId: String(row.agent_id),
    modelOverride: row.model_override === null ? null : String(row.model_override),
    role: row.role as SwarmMemberRole,
    brief: String(row.brief),
    workspaceMode: row.workspace_mode as SwarmWorkspaceMode,
    worktreePath: row.worktree_path === null ? null : String(row.worktree_path),
    branchName: row.branch_name === null ? null : String(row.branch_name),
    channels: parseStringArray(row.channels_json, ['main']),
    state: row.state as SwarmMemberState,
    lastReadSeq: Number(row.last_read_seq),
    externalSessionId: row.external_session_id === null ? null : String(row.external_session_id),
    lastError: row.last_error === null ? null : String(row.last_error),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToBoardMessage(row: Record<string, unknown>): BoardMessage {
  return {
    id: String(row.id),
    swarmId: String(row.swarm_id),
    seq: Number(row.seq),
    channel: String(row.channel),
    authorName: String(row.author_name),
    authorAgentId: row.author_agent_id === null ? null : String(row.author_agent_id),
    text: String(row.text),
    mentions: parseStringArray(row.mentions_json, []),
    isDone: Number(row.is_done) === 1,
    isStall: Number(row.is_stall) === 1,
    createdAt: String(row.created_at),
  };
}

export class SwarmRepository {
  constructor(public readonly db: DatabaseSync) {}

  // --- Swarms ---
  createSwarm(input: { id?: string; workspaceId: string; title: string; maxTurns?: number }): Swarm {
    const id = input.id ?? randomUUID();
    const now = nowIso();
    const maxTurns = input.maxTurns ?? 30;
    this.db
      .prepare(
        'INSERT INTO swarms (id, workspace_id, title, status, max_turns, turn_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.workspaceId, input.title, 'active', maxTurns, 0, now, now);
    return this.getSwarm(id)!;
  }

  getSwarm(id: string): Swarm | null {
    const row = this.db.prepare('SELECT * FROM swarms WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToSwarm(row) : null;
  }

  listSwarmsByWorkspace(workspaceId: string): Swarm[] {
    const rows = this.db
      .prepare('SELECT * FROM swarms WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(workspaceId) as Record<string, unknown>[];
    return rows.map(rowToSwarm);
  }

  updateSwarm(
    id: string,
    patch: Partial<{ title: string; status: SwarmStatus; maxTurns: number; turnCount: number }>
  ): Swarm | null {
    const existing = this.getSwarm(id);
    if (!existing) return null;

    const fields: string[] = [];
    const values: SQLInputValue[] = [];
    if (patch.title !== undefined) {
      fields.push('title = ?');
      values.push(patch.title);
    }
    if (patch.status !== undefined) {
      fields.push('status = ?');
      values.push(patch.status);
    }
    if (patch.maxTurns !== undefined) {
      fields.push('max_turns = ?');
      values.push(patch.maxTurns);
    }
    if (patch.turnCount !== undefined) {
      fields.push('turn_count = ?');
      values.push(patch.turnCount);
    }

    fields.push('updated_at = ?');
    values.push(nowIso());
    values.push(id);

    this.db.prepare(`UPDATE swarms SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.getSwarm(id);
  }

  incrementTurnCount(id: string): Swarm | null {
    const now = nowIso();
    this.db.prepare('UPDATE swarms SET turn_count = turn_count + 1, updated_at = ? WHERE id = ?').run(now, id);
    return this.getSwarm(id);
  }

  // --- Channels ---
  createChannel(input: { id?: string; swarmId: string; name: string; topic?: string }): SwarmChannel {
    const id = input.id ?? randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        'INSERT INTO swarm_channels (id, swarm_id, name, topic, archived, created_at) VALUES (?, ?, ?, ?, 0, ?)'
      )
      .run(id, input.swarmId, input.name, input.topic ?? '', now);
    return this.getChannel(input.swarmId, input.name)!;
  }

  getChannel(swarmId: string, name: string): SwarmChannel | null {
    const row = this.db
      .prepare('SELECT * FROM swarm_channels WHERE swarm_id = ? AND name = ?')
      .get(swarmId, name) as Record<string, unknown> | undefined;
    return row ? rowToChannel(row) : null;
  }

  listChannels(swarmId: string): SwarmChannel[] {
    const rows = this.db
      .prepare('SELECT * FROM swarm_channels WHERE swarm_id = ? ORDER BY created_at ASC')
      .all(swarmId) as Record<string, unknown>[];
    return rows.map(rowToChannel);
  }

  // --- Members ---
  createMember(input: {
    id?: string;
    swarmId: string;
    name: string;
    agentId: string;
    modelOverride?: string | null;
    role?: SwarmMemberRole;
    brief: string;
    workspaceMode?: SwarmWorkspaceMode;
    worktreePath?: string | null;
    branchName?: string | null;
    channels?: string[];
    state?: SwarmMemberState;
  }): SwarmMember {
    const id = input.id ?? randomUUID();
    const now = nowIso();
    const channels = input.channels && input.channels.length > 0 ? input.channels : ['main'];
    this.db
      .prepare(
        `INSERT INTO swarm_members (
          id, swarm_id, name, agent_id, model_override, role, brief,
          workspace_mode, worktree_path, branch_name, channels_json,
          state, last_read_seq, external_session_id, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.swarmId,
        input.name,
        input.agentId,
        input.modelOverride ?? null,
        input.role ?? 'worker',
        input.brief,
        input.workspaceMode ?? 'inherit',
        input.worktreePath ?? null,
        input.branchName ?? null,
        JSON.stringify(channels),
        input.state ?? 'waiting',
        now,
        now
      );
    return this.getMember(input.swarmId, input.name)!;
  }

  getMember(swarmId: string, name: string): SwarmMember | null {
    const row = this.db
      .prepare('SELECT * FROM swarm_members WHERE swarm_id = ? AND name = ?')
      .get(swarmId, name) as Record<string, unknown> | undefined;
    return row ? rowToMember(row) : null;
  }

  listMembers(swarmId: string): SwarmMember[] {
    const rows = this.db
      .prepare('SELECT * FROM swarm_members WHERE swarm_id = ? ORDER BY created_at ASC')
      .all(swarmId) as Record<string, unknown>[];
    return rows.map(rowToMember);
  }

  updateMember(
    swarmId: string,
    name: string,
    patch: Partial<{
      agentId: string;
      modelOverride: string | null;
      role: SwarmMemberRole;
      brief: string;
      workspaceMode: SwarmWorkspaceMode;
      worktreePath: string | null;
      branchName: string | null;
      channels: string[];
      state: SwarmMemberState;
      lastReadSeq: number;
      externalSessionId: string | null;
      lastError: string | null;
    }>
  ): SwarmMember | null {
    const existing = this.getMember(swarmId, name);
    if (!existing) return null;

    const fields: string[] = [];
    const values: SQLInputValue[] = [];
    if (patch.agentId !== undefined) {
      fields.push('agent_id = ?');
      values.push(patch.agentId);
    }
    if (patch.modelOverride !== undefined) {
      fields.push('model_override = ?');
      values.push(patch.modelOverride);
    }
    if (patch.role !== undefined) {
      fields.push('role = ?');
      values.push(patch.role);
    }
    if (patch.brief !== undefined) {
      fields.push('brief = ?');
      values.push(patch.brief);
    }
    if (patch.workspaceMode !== undefined) {
      fields.push('workspace_mode = ?');
      values.push(patch.workspaceMode);
    }
    if (patch.worktreePath !== undefined) {
      fields.push('worktree_path = ?');
      values.push(patch.worktreePath);
    }
    if (patch.branchName !== undefined) {
      fields.push('branch_name = ?');
      values.push(patch.branchName);
    }
    if (patch.channels !== undefined) {
      fields.push('channels_json = ?');
      values.push(JSON.stringify(patch.channels));
    }
    if (patch.state !== undefined) {
      fields.push('state = ?');
      values.push(patch.state);
    }
    if (patch.lastReadSeq !== undefined) {
      fields.push('last_read_seq = ?');
      values.push(patch.lastReadSeq);
    }
    if (patch.externalSessionId !== undefined) {
      fields.push('external_session_id = ?');
      values.push(patch.externalSessionId);
    }
    if (patch.lastError !== undefined) {
      fields.push('last_error = ?');
      values.push(patch.lastError);
    }

    fields.push('updated_at = ?');
    values.push(nowIso());
    values.push(swarmId, name);

    this.db.prepare(`UPDATE swarm_members SET ${fields.join(', ')} WHERE swarm_id = ? AND name = ?`).run(...values);
    return this.getMember(swarmId, name);
  }

  // --- Board Messages ---
  appendBoardMessage(input: {
    id?: string;
    swarmId: string;
    channel?: string;
    authorName: string;
    authorAgentId?: string | null;
    text: string;
    mentions: string[];
    isDone: boolean;
    isStall: boolean;
  }): BoardMessage {
    const id = input.id ?? randomUUID();
    const channel = input.channel || 'main';
    const now = nowIso();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const seqRow = this.db
        .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM board_messages WHERE swarm_id = ?')
        .get(input.swarmId) as Record<string, unknown>;
      const seq = Number(seqRow.next_seq);

      this.db
        .prepare(
          `INSERT INTO board_messages (
            id, swarm_id, seq, channel, author_name, author_agent_id,
            text, mentions_json, is_done, is_stall, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.swarmId,
          seq,
          channel,
          input.authorName,
          input.authorAgentId ?? null,
          input.text,
          JSON.stringify(input.mentions),
          input.isDone ? 1 : 0,
          input.isStall ? 1 : 0,
          now
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const row = this.db.prepare('SELECT * FROM board_messages WHERE id = ?').get(id) as Record<string, unknown>;
    return rowToBoardMessage(row);
  }

  listBoardMessages(
    swarmId: string,
    opts?: { since?: number; seqs?: number[]; channel?: string; channels?: string[]; limit?: number }
  ): BoardMessage[] {
    if (opts?.seqs !== undefined) {
      if (opts.seqs.length === 0) return [];
      const conditions = ['swarm_id = ?', `seq IN (${opts.seqs.map(() => '?').join(', ')})`];
      const params: SQLInputValue[] = [swarmId, ...opts.seqs];
      if (opts.channel) {
        conditions.push('channel = ?');
        params.push(opts.channel);
      } else if (opts.channels && opts.channels.length > 0) {
        conditions.push(`channel IN (${opts.channels.map(() => '?').join(', ')})`);
        params.push(...opts.channels);
      }
      const rows = this.db
        .prepare(`SELECT * FROM board_messages WHERE ${conditions.join(' AND ')} ORDER BY seq ASC`)
        .all(...params) as Record<string, unknown>[];
      return rows.map(rowToBoardMessage);
    }

    const conditions = ['swarm_id = ?'];
    const params: SQLInputValue[] = [swarmId];

    if (opts?.channel) {
      conditions.push('channel = ?');
      params.push(opts.channel);
    } else if (opts?.channels && opts.channels.length > 0) {
      conditions.push(`channel IN (${opts.channels.map(() => '?').join(', ')})`);
      params.push(...opts.channels);
    }

    const limit = opts?.limit ?? 100;

    if (opts?.since !== undefined) {
      conditions.push('seq > ?');
      params.push(opts.since);
      params.push(limit);
      const rows = this.db
        .prepare(`SELECT * FROM board_messages WHERE ${conditions.join(' AND ')} ORDER BY seq ASC LIMIT ?`)
        .all(...params) as Record<string, unknown>[];
      return rows.map(rowToBoardMessage);
    }

    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT * FROM board_messages WHERE ${conditions.join(' AND ')} ORDER BY seq DESC LIMIT ?
        ) ORDER BY seq ASC`
      )
      .all(...params) as Record<string, unknown>[];
    return rows.map(rowToBoardMessage);
  }

  countAuthorMessages(swarmId: string, authorName: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM board_messages WHERE swarm_id = ? AND author_name = ?')
      .get(swarmId, authorName) as Record<string, unknown>;
    return Number(row.cnt);
  }
}
