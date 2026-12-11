import { useEffect } from 'react';
import type { AgentProfile, UsageBucket } from '@legion/shared';
import { Loader2, RefreshCw, User } from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(n);
}

function formatReset(iso: string | null): string {
  if (!iso) return '';
  const diffMin = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  if (Number.isNaN(diffMin) || diffMin <= 0) return 'se reinició';
  const d = Math.floor(diffMin / 1440);
  const h = Math.floor((diffMin % 1440) / 60);
  const m = diffMin % 60;
  if (d > 0) return `reinicia en ${d}d ${h}h`;
  if (h > 0) return `reinicia en ${h}h ${m}m`;
  return `reinicia en ${m}m`;
}

function barColor(remaining: number): string {
  if (remaining <= 0.1) return 'bg-rose-500';
  if (remaining <= 0.35) return 'bg-amber-400';
  return 'bg-emerald-500';
}

function BucketRow({ bucket }: { bucket: UsageBucket }) {
  const windowLabel = bucket.window === '5h' ? '5 h' : bucket.window === 'weekly' ? 'Semanal' : bucket.label;

  if (bucket.remainingFraction !== null) {
    const pct = Math.round(bucket.remainingFraction * 100);
    return (
      <div title={`${bucket.group ?? ''} ${bucket.label}`.trim()}>
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-zinc-400">
            {bucket.group ? `${bucket.group} · ` : ''}
            {windowLabel}
          </span>
          <span className="font-mono text-zinc-300">
            {pct}% restante
            {bucket.resetTime ? (
              <span className="text-zinc-500"> · {formatReset(bucket.resetTime)}</span>
            ) : null}
          </span>
        </div>
        <div className="mt-0.5 h-1 overflow-hidden rounded bg-zinc-800">
          <div
            className={`h-full ${barColor(bucket.remainingFraction)}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between text-[10px]">
      <span className="text-zinc-400">{bucket.label}</span>
      <span className="font-mono text-zinc-300">
        ~{formatTokens(bucket.usedTokens ?? 0)} tokens
        {bucket.resetTime ? (
          <span className="text-zinc-500"> · {formatReset(bucket.resetTime)}</span>
        ) : null}
      </span>
    </div>
  );
}

/** Login activo + consumo/resto de una cuenta LLM (solo CLIs: claude / agy). */
export function AccountInfoBlock({ agent }: { agent: AgentProfile }) {
  const info = useLegionStore((s) => s.accountInfo[agent.id]);
  const fetchError = useLegionStore((s) => s.accountInfoError[agent.id] ?? null);
  const loading = useLegionStore((s) => Boolean(s.accountInfoLoading[agent.id]));
  const loadAccountInfo = useLegionStore((s) => s.loadAccountInfo);

  const supported = agent.provider === 'claude' || agent.provider === 'antigravity';

  useEffect(() => {
    if (supported) void loadAccountInfo(agent.id);
  }, [supported, agent.id, agent.configDir, loadAccountInfo]);

  if (!supported) return null;

  const identity = info?.identity ?? null;
  const usage = info?.usage ?? null;

  return (
    <div className="mt-1.5 space-y-1.5 rounded border border-zinc-800/80 bg-zinc-950/60 p-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <User className="h-3 w-3 shrink-0 text-sky-400" />
          {fetchError ? (
            <span className="text-[10px] text-rose-300" title={fetchError}>
              No se pudo consultar: {fetchError} (¿reiniciaste el daemon core?)
            </span>
          ) : agent.provider === 'antigravity' ? (
            <span className="truncate text-[10px] text-zinc-400" title="agy no expone el email de login">
              Login: sesión de agy (email no expuesto)
            </span>
          ) : identity === null ? (
            <span className="text-[10px] text-zinc-500">Consultando login…</span>
          ) : identity.loggedIn ? (
            <span
              className="truncate font-mono text-[10px] text-sky-200"
              title={[identity.email, identity.orgName, identity.plan, identity.authMethod]
                .filter(Boolean)
                .join(' · ')}
            >
              {identity.email ?? 'sesión activa'}
              {identity.plan ? ` · ${identity.plan}` : ''}
              {identity.orgName ? ` · ${identity.orgName}` : ''}
            </span>
          ) : (
            <span className="truncate text-[10px] text-rose-300" title={identity.error ?? undefined}>
              Sin sesión{identity.error ? `: ${identity.error}` : ' — iniciá sesión en su consola'}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadAccountInfo(agent.id, true)}
          disabled={loading}
          title="Actualizar login y consumo"
          className="shrink-0 rounded p-0.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-40"
        >
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
        </button>
      </div>

      {usage && usage.buckets.length > 0 && (
        <div className="space-y-1" title={usage.note ?? undefined}>
          {usage.buckets.map((b) => (
            <BucketRow key={b.id} bucket={b} />
          ))}
          {usage.estimated && (
            <p className="text-[9px] leading-tight text-zinc-600">
              Estimado local (Anthropic no expone el restante).
            </p>
          )}
        </div>
      )}
      {usage && usage.buckets.length === 0 && usage.note && (
        <p className="text-[9px] text-amber-300/80">{usage.note}</p>
      )}
    </div>
  );
}
