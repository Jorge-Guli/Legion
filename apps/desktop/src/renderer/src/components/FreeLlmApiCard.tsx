import { useEffect, useState } from 'react';
import type { FreeLlmApiStatus } from '@legion/shared';
import { Loader2, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';
import { api } from '../lib/api';

const STATE_LABEL: Record<FreeLlmApiStatus['state'], string> = {
  off: 'Apagado',
  starting: 'Arrancando…',
  running: 'Corriendo',
  error: 'Con error',
  missing: 'No incluido',
};

const STATE_CLASS: Record<FreeLlmApiStatus['state'], string> = {
  off: 'text-zinc-400',
  starting: 'text-sky-300',
  running: 'text-emerald-300',
  error: 'text-red-300',
  missing: 'text-zinc-500',
};

/** Nombres de las plataformas de FreeLLMAPI que se muestran (las demás van como vienen). */
const PLATFORM_LABEL: Record<string, string> = {
  aihorde: 'AI Horde',
  aisense: 'AISense',
  halx: 'Halx',
  keenable: 'Keenable (búsqueda)',
  kilo: 'Kilo',
  ovh: 'OVH',
  parallel: 'Parallel (búsqueda)',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  cerebras: 'Cerebras',
  google: 'Google AI Studio',
  nvidia: 'NVIDIA NIM',
  mistral: 'Mistral',
  huggingface: 'Hugging Face',
  opencode: 'OpenCode Zen',
  custom: 'endpoint propio',
};

const label = (platform: string) => PLATFORM_LABEL[platform] ?? platform;

/**
 * Panel "Gratis": el FreeLLMAPI que corre dentro de Legion. Junta las capas gratis de las cuentas de agregador
 * (sus claves le llegan solas) y la cuenta "Gratis (FreeLLMAPI)" lo usa con el modelo `auto`.
 */
export function FreeLlmApiCard() {
  const [status, setStatus] = useState<FreeLlmApiStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState<'restart' | 'keyless' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .getFreeLlmApiStatus()
        .then((s) => alive && setStatus(s))
        .catch(() => alive && setStatus(null));
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (status === undefined) return null;
  if (status === null) {
    return <section className="p-3 text-[11px] text-zinc-500">FreeLLMAPI está desactivado en este daemon.</section>;
  }

  const run = async (kind: 'restart' | 'keyless', action: () => Promise<FreeLlmApiStatus>) => {
    setBusy(kind);
    setError(null);
    try {
      setStatus(await action());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const platforms = [...new Set(status.keys.map((k) => k.platform))];
  const nothingToUse = status.keys.length === 0 && !status.keyless.enabled;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <section className="space-y-2 border-b border-zinc-800/80 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Modelos gratis</h3>
            <span className={`text-[10px] ${STATE_CLASS[status.state]}`}>{STATE_LABEL[status.state]}</span>
          </div>
          {status.state !== 'missing' && (
            <button
              type="button"
              onClick={() => void run('restart', () => api.restartFreeLlmApi())}
              disabled={busy !== null || status.state === 'starting'}
              className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              {busy === 'restart' ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
              <span>Reiniciar</span>
            </button>
          )}
        </div>
        <p className="text-[11px] leading-relaxed text-zinc-400">
          Usá la cuenta <span className="text-zinc-200">Gratis (FreeLLMAPI)</span> con el modelo{' '}
          <code className="text-zinc-300">auto</code>: junta las capas gratis de todos tus servicios y, si uno se queda
          sin cuota, pasa solo a otro.
        </p>
        {(status.error || error) && <p className="text-[11px] text-red-300">{error ?? status.error}</p>}
      </section>

      <section className="space-y-1.5 border-b border-zinc-800/80 p-3">
        <h4 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Tus cuentas</h4>
        {status.keys.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-zinc-400">
            Todavía ninguna. Agregá una cuenta de OpenRouter, Groq, Google AI Studio, Cerebras, Mistral… con su clave
            gratis: le llega sola, sin configurar nada más.
          </p>
        ) : (
          <ul className="space-y-0.5 text-[11px] text-zinc-300">
            {status.keys.map((k) => (
              <li key={k.accountId} className="flex justify-between gap-2">
                <span className="truncate">{k.accountName}</span>
                <span className="shrink-0 text-zinc-500">{label(k.platform)}</span>
              </li>
            ))}
          </ul>
        )}
        {platforms.length > 0 && (
          <p className="text-[10px] text-zinc-500">
            {platforms.length} servicio(s): {platforms.map(label).join(', ')}
          </p>
        )}
      </section>

      <section className="space-y-2 border-b border-zinc-800/80 p-3">
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={status.keyless.enabled}
            disabled={busy !== null || status.state === 'missing'}
            onChange={(e) => {
              const enabled = e.target.checked;
              void run('keyless', () => api.setFreeLlmApiKeyless(enabled));
            }}
          />
          <span className="space-y-1">
            <span className="flex items-center gap-1 text-[11px] font-medium text-zinc-200">
              Sumar proveedores que no piden clave
              {busy === 'keyless' && <Loader2 className="h-3 w-3 animate-spin" />}
            </span>
            <span className="flex gap-1 text-[10px] leading-relaxed text-amber-200/80">
              <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                Sirven sin cuenta, pero quien los corre ve lo que mandás (AI Horde, por ejemplo, es una red de
                voluntarios). No los actives para código o datos privados.
              </span>
            </span>
          </span>
        </label>
        {status.keyless.enabled && status.keyless.active.length > 0 && (
          <p className="text-[10px] text-zinc-500">Prendidos: {status.keyless.active.map(label).join(', ')}</p>
        )}
        {status.keyless.enabled && status.keyless.active.length === 0 && status.state === 'running' && (
          <p className="text-[10px] text-zinc-500">
            FreeLLMAPI todavía no recibió su catálogo con proveedores sin clave: aparecen solos más adelante.
          </p>
        )}
      </section>

      {nothingToUse && status.state === 'running' && (
        <p className="p-3 text-[11px] text-amber-200/90">
          Sin cuentas ni proveedores sin clave, la cuenta Gratis no tiene modelos: agregá una cuenta o activá la opción
          de arriba.
        </p>
      )}

      {status.version && (
        <p className="mt-auto p-3 text-[10px] text-zinc-600">
          FreeLLMAPI v{status.version} · {status.commit?.slice(0, 7)} · puerto {status.port ?? '—'} · MIT
        </p>
      )}
    </div>
  );
}
