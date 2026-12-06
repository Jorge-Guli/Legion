import { createReadStream, existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type {
  AccountIdentity,
  AccountInfo,
  AccountUsage,
  AgentProfile,
  UsageBucket,
  UsageWindow,
} from '@legion/shared';
import { resolveExecutable, spawnCommand } from '../adapters/discovery.js';

const CACHE_TTL_MS = 60_000;
const CLI_TIMEOUT_MS = 15_000;
const HOUR_MS = 3_600_000;

export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2));
  return p;
}

/** Directorio de configuración efectivo de una cuenta Claude (CLAUDE_CONFIG_DIR o ~/.claude). */
export function claudeConfigDirOf(agent: AgentProfile): string {
  return agent.configDir ? expandHome(agent.configDir) : join(homedir(), '.claude');
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Parsea la salida JSON de `claude auth status`. */
export function parseClaudeAuthStatus(stdout: string): AccountIdentity {
  try {
    const data = JSON.parse(stdout.trim()) as Record<string, unknown>;
    return {
      loggedIn: data.loggedIn === true,
      email: str(data.email),
      orgName: str(data.orgName),
      plan: str(data.subscriptionType),
      authMethod: str(data.authMethod),
      error: null,
    };
  } catch {
    return {
      loggedIn: false,
      email: null,
      orgName: null,
      plan: null,
      authMethod: null,
      error: 'No se pudo interpretar la salida de `claude auth status`.',
    };
  }
}

/** Parsea `agy usage --json` (cuotas oficiales por grupo de modelos). */
export function parseAgyUsage(stdout: string): AccountUsage {
  const empty: AccountUsage = { source: 'agy-quota', estimated: false, buckets: [], note: null };
  try {
    const root = JSON.parse(stdout.trim()) as Record<string, unknown>;
    const command = root.command as Record<string, unknown> | undefined;
    const data = command?.data as Record<string, unknown> | undefined;
    const groups = Array.isArray(data?.groups) ? (data.groups as Array<Record<string, unknown>>) : [];
    const buckets: UsageBucket[] = [];
    for (const g of groups) {
      const groupName = str(g.name);
      const list = Array.isArray(g.buckets) ? (g.buckets as Array<Record<string, unknown>>) : [];
      for (const b of list) {
        const w = b.window === '5h' || b.window === 'weekly' ? (b.window as UsageWindow) : 'other';
        buckets.push({
          id: str(b.id) ?? `${groupName}-${w}`,
          group: groupName,
          label: str(b.name) ?? w,
          window: w,
          remainingFraction:
            typeof b.remaining_fraction === 'number' ? Math.max(0, Math.min(1, b.remaining_fraction)) : null,
          usedTokens: null,
          resetTime: str(b.reset_time),
        });
      }
    }
    return { ...empty, buckets };
  } catch {
    return { ...empty, note: 'No se pudo interpretar la salida de `agy usage`.' };
  }
}

interface UsageEvent {
  ts: number;
  tokens: number;
}

async function* walkJsonl(dir: string, minMtimeMs: number): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walkJsonl(full, minMtimeMs);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        if ((await stat(full)).mtimeMs >= minMtimeMs) yield full;
      } catch {
        // archivo desaparecido
      }
    }
  }
}

/**
 * Suma tokens consumidos (input + output + cache_creation) leyendo los transcripts locales
 * de Claude Code en `<configDir>/projects`. Es una ESTIMACIÓN: Anthropic no expone el restante.
 */
export async function scanClaudeLocalUsage(
  configDir: string,
  now = Date.now()
): Promise<{ tokens5h: number; tokensWeek: number; firstIn5h: number | null; firstInWeek: number | null }> {
  const weekAgo = now - 7 * 24 * HOUR_MS;
  const fiveHAgo = now - 5 * HOUR_MS;
  const projectsDir = join(configDir, 'projects');
  const seen = new Set<string>();
  const events: UsageEvent[] = [];

  for await (const file of walkJsonl(projectsDir, weekAgo)) {
    const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.includes('"usage"')) continue;
      try {
        const rec = JSON.parse(line) as Record<string, unknown>;
        const message = rec.message as Record<string, unknown> | undefined;
        const usage = message?.usage as Record<string, unknown> | undefined;
        const ts = Date.parse(String(rec.timestamp ?? ''));
        if (!usage || Number.isNaN(ts) || ts < weekAgo) continue;
        const key = `${String(message?.id ?? '')}:${String(rec.requestId ?? '')}`;
        if (key !== ':' ) {
          if (seen.has(key)) continue;
          seen.add(key);
        }
        const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
        events.push({
          ts,
          tokens: n(usage.input_tokens) + n(usage.output_tokens) + n(usage.cache_creation_input_tokens),
        });
      } catch {
        // línea no JSON
      }
    }
  }

  let tokens5h = 0;
  let tokensWeek = 0;
  let firstIn5h: number | null = null;
  let firstInWeek: number | null = null;
  for (const e of events) {
    tokensWeek += e.tokens;
    if (firstInWeek === null || e.ts < firstInWeek) firstInWeek = e.ts;
    if (e.ts >= fiveHAgo) {
      tokens5h += e.tokens;
      if (firstIn5h === null || e.ts < firstIn5h) firstIn5h = e.ts;
    }
  }
  return { tokens5h, tokensWeek, firstIn5h, firstInWeek };
}

export class AccountInfoService {
  private readonly cache = new Map<string, { at: number; info: AccountInfo }>();

  invalidate(agentId?: string): void {
    if (agentId) this.cache.delete(agentId);
    else this.cache.clear();
  }

  async getInfo(agent: AgentProfile, force = false): Promise<AccountInfo> {
    const cached = this.cache.get(agent.id);
    if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.info;

    const [identity, usage] = await Promise.all([
      this.fetchIdentity(agent).catch((err) => this.identityError(err)),
      this.fetchUsage(agent).catch(
        (err): AccountUsage => ({
          source: 'none',
          estimated: false,
          buckets: [],
          note: err instanceof Error ? err.message : String(err),
        })
      ),
    ]);

    const info: AccountInfo = { agentId: agent.id, identity, usage, fetchedAt: new Date().toISOString() };
    this.cache.set(agent.id, { at: Date.now(), info });
    return info;
  }

  private identityError(err: unknown): AccountIdentity {
    return {
      loggedIn: false,
      email: null,
      orgName: null,
      plan: null,
      authMethod: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  private async fetchIdentity(agent: AgentProfile): Promise<AccountIdentity | null> {
    if (agent.provider !== 'claude') return null;
    const exe = resolveExecutable('claude');
    if (!exe) return this.identityError(new Error('CLI claude no detectado.'));
    const configDir = claudeConfigDirOf(agent);
    if (!existsSync(configDir)) {
      return this.identityError(new Error(`Perfil no encontrado: ${configDir} (¿falta iniciar sesión?)`));
    }
    const out = await spawnCommand(exe, ['auth', 'status'], {
      cwd: process.cwd(),
      env: { CLAUDE_CONFIG_DIR: configDir },
      timeoutMs: CLI_TIMEOUT_MS,
    });
    // `claude auth status` devuelve exit 1 cuando no hay sesión, pero igual imprime JSON.
    return parseClaudeAuthStatus(out.stdout);
  }

  private async fetchUsage(agent: AgentProfile): Promise<AccountUsage | null> {
    if (agent.provider === 'antigravity') {
      const exe = resolveExecutable('antigravity');
      if (!exe) throw new Error('CLI agy no detectado.');
      const out = await spawnCommand(exe, ['usage', '--json'], {
        cwd: process.cwd(),
        timeoutMs: CLI_TIMEOUT_MS,
      });
      return parseAgyUsage(out.stdout);
    }

    if (agent.provider === 'claude') {
      const configDir = claudeConfigDirOf(agent);
      const scan = await scanClaudeLocalUsage(configDir);
      const iso = (ms: number | null, windowMs: number) =>
        ms === null ? null : new Date(ms + windowMs).toISOString();
      return {
        source: 'claude-local',
        estimated: true,
        buckets: [
          {
            id: 'claude-5h',
            group: null,
            label: 'Últimas 5 h',
            window: '5h',
            remainingFraction: null,
            usedTokens: scan.tokens5h,
            resetTime: iso(scan.firstIn5h, 5 * HOUR_MS),
          },
          {
            id: 'claude-week',
            group: null,
            label: 'Últimos 7 días',
            window: 'weekly',
            remainingFraction: null,
            usedTokens: scan.tokensWeek,
            resetTime: null,
          },
        ],
        note:
          'Anthropic no expone el restante por API/CLI. Se muestran tokens consumidos (input + output + cache escrito) leídos de los transcripts locales de este perfil; no incluye uso en claude.ai ni otros equipos.',
      };
    }

    return null;
  }
}
