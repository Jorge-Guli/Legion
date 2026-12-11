import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { EndpointPreset, RouterProviderEntry, RouterStrategy } from '@legion/shared';
import { SecretBox } from '../security/crypto.js';

function nowIso(): string {
  return new Date().toISOString();
}

function rowToProvider(row: Record<string, unknown>): RouterProviderEntry {
  return {
    id: String(row.id),
    name: String(row.name),
    preset: String(row.preset) as EndpointPreset,
    baseUrl: String(row.base_url),
    model: String(row.model),
    hasApiKey: Boolean(row.api_key_enc),
    agentId: row.agent_id === null || row.agent_id === undefined ? null : String(row.agent_id),
    enabled: Number(row.enabled) === 1,
    priority: Number(row.priority),
    requestCount: Number(row.request_count),
    errorCount: Number(row.error_count),
    avgLatencyMs: row.avg_latency_ms === null || row.avg_latency_ms === undefined ? null : Number(row.avg_latency_ms),
    cooldownUntil: row.cooldown_until === null ? null : String(row.cooldown_until),
    lastError: row.last_error === null ? null : String(row.last_error),
    lastUsedAt: row.last_used_at === null ? null : String(row.last_used_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class RouterRepository {
  constructor(
    public readonly db: DatabaseSync,
    private readonly secretBox: SecretBox = new SecretBox()
  ) {}

  getStrategy(): RouterStrategy {
    const row = this.db.prepare("SELECT strategy FROM router_settings WHERE id = 'default'").get() as
      | Record<string, unknown>
      | undefined;
    return row ? (String(row.strategy) as RouterStrategy) : 'priority';
  }

  setStrategy(strategy: RouterStrategy): RouterStrategy {
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO router_settings (id, strategy, updated_at) VALUES ('default', ?, ?)
         ON CONFLICT(id) DO UPDATE SET strategy = excluded.strategy, updated_at = excluded.updated_at`
      )
      .run(strategy, now);
    return this.getStrategy();
  }

  listProviders(): RouterProviderEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM router_providers ORDER BY priority ASC, created_at ASC')
      .all() as Record<string, unknown>[];
    return rows.map(rowToProvider);
  }

  getProvider(id: string): RouterProviderEntry | null {
    const row = this.db.prepare('SELECT * FROM router_providers WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToProvider(row) : null;
  }

  createProvider(input: {
    id?: string;
    name: string;
    preset: EndpointPreset;
    baseUrl: string;
    model: string;
    apiKey?: string | null;
    agentId?: string | null;
    enabled?: boolean;
    priority?: number;
  }): RouterProviderEntry {
    const id = input.id ?? randomUUID();
    const now = nowIso();
    const encryptedKey = input.apiKey ? this.secretBox.encrypt(input.apiKey) : null;
    this.db
      .prepare(
        `INSERT INTO router_providers (
          id, name, preset, base_url, model, api_key_enc, agent_id, enabled, priority,
          request_count, error_count, avg_latency_ms, cooldown_until, last_error, last_used_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.preset,
        input.baseUrl,
        input.model,
        encryptedKey,
        input.agentId ?? null,
        input.enabled === false ? 0 : 1,
        input.priority ?? 100,
        now,
        now
      );
    return this.getProvider(id)!;
  }

  updateProvider(
    id: string,
    patch: Partial<{
      name: string;
      preset: EndpointPreset;
      baseUrl: string;
      model: string;
      apiKey: string | null;
      enabled: boolean;
      priority: number;
    }>
  ): RouterProviderEntry | null {
    const existing = this.getProvider(id);
    if (!existing) return null;

    const fields: string[] = [];
    const values: SQLInputValue[] = [];
    if (patch.name !== undefined) {
      fields.push('name = ?');
      values.push(patch.name);
    }
    if (patch.preset !== undefined) {
      fields.push('preset = ?');
      values.push(patch.preset);
    }
    if (patch.baseUrl !== undefined) {
      fields.push('base_url = ?');
      values.push(patch.baseUrl);
    }
    if (patch.model !== undefined) {
      fields.push('model = ?');
      values.push(patch.model);
    }
    if (patch.apiKey !== undefined) {
      fields.push('api_key_enc = ?');
      values.push(patch.apiKey ? this.secretBox.encrypt(patch.apiKey) : null);
    }
    if (patch.enabled !== undefined) {
      fields.push('enabled = ?');
      values.push(patch.enabled ? 1 : 0);
    }
    if (patch.priority !== undefined) {
      fields.push('priority = ?');
      values.push(patch.priority);
    }

    fields.push('updated_at = ?');
    values.push(nowIso());
    values.push(id);

    this.db.prepare(`UPDATE router_providers SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.getProvider(id);
  }

  deleteProvider(id: string): boolean {
    const res = this.db.prepare('DELETE FROM router_providers WHERE id = ?').run(id);
    return res.changes > 0;
  }

  deleteProvidersForAgent(agentId: string): number {
    return Number(this.db.prepare('DELETE FROM router_providers WHERE agent_id = ?').run(agentId).changes);
  }

  getDecryptedApiKey(id: string): string | null {
    const row = this.db.prepare('SELECT api_key_enc FROM router_providers WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row || !row.api_key_enc) return null;
    return this.secretBox.decrypt(String(row.api_key_enc));
  }

  recordSuccess(id: string, latencyMs: number): void {
    const existing = this.getProvider(id);
    if (!existing) return;
    const now = nowIso();
    const prevCount = existing.requestCount;
    const nextAvg =
      existing.avgLatencyMs === null
        ? Math.round(latencyMs)
        : Math.round((existing.avgLatencyMs * prevCount + latencyMs) / (prevCount + 1));

    this.db
      .prepare(
        `UPDATE router_providers
         SET request_count = request_count + 1,
             avg_latency_ms = ?,
             cooldown_until = NULL,
             last_error = NULL,
             last_used_at = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(nextAvg, now, now, id);
  }

  recordFailure(id: string, error: string, cooldownMs: number): void {
    const now = nowIso();
    const cooldownUntil = new Date(Date.now() + Math.max(1000, cooldownMs)).toISOString();
    this.db
      .prepare(
        `UPDATE router_providers
         SET error_count = error_count + 1,
             cooldown_until = ?,
             last_error = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(cooldownUntil, error, now, id);
  }

  resetCooldown(id: string): RouterProviderEntry | null {
    const existing = this.getProvider(id);
    if (!existing) return null;
    this.db
      .prepare('UPDATE router_providers SET cooldown_until = NULL, last_error = NULL, updated_at = ? WHERE id = ?')
      .run(nowIso(), id);
    return this.getProvider(id);
  }
}
