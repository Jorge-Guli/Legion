import { useEffect, useState } from 'react';
import type { FreeLlmApiStatus } from '@legion/shared';
import { Loader2, RotateCcw, Sparkles } from 'lucide-react';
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

/**
 * Estado del FreeLLMAPI que corre dentro de Legion: junta las capas gratis de las cuentas de agregador
 * (sus claves le llegan solas) y la cuenta "Gratis (FreeLLMAPI)" lo usa con el modelo `auto`.
 */
export function FreeLlmApiCard() {
  const [status, setStatus] = useState<FreeLlmApiStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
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
    return (
      <section className="shrink-0 p-3 text-[11px] text-zinc-500">FreeLLMAPI está desactivado en este daemon.</section>
    );
  }

  const restart = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.restartFreeLlmApi());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const platforms = [...new Set(status.keys.map((k) => k.platform))];

  return (
    <section className="shrink-0 space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-violet-300" />
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">FreeLLMAPI</h3>
          <span className={`text-[10px] ${STATE_CLASS[status.state]}`}>{STATE_LABEL[status.state]}</span>
        </div>
        {status.state !== 'missing' && (
          <button
            type="button"
            onClick={() => void restart()}
            disabled={busy || status.state === 'starting'}
            className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
            <span>Reiniciar</span>
          </button>
        )}
      </div>
      <p className="text-[11px] leading-relaxed text-zinc-400">
        Junta las capas gratis de tus cuentas en un solo modelo <code className="text-zinc-300">auto</code>: usá la
        cuenta <span className="text-zinc-200">Gratis (FreeLLMAPI)</span>. Cada cuenta de agregador que agregues le pasa
        su clave sola; también usa proveedores que no piden clave.
      </p>
      <div className="text-[11px] text-zinc-400">
        {status.keys.length === 0 ? (
          <span>Sin claves todavía: solo proveedores sin clave. Agregá cuentas de OpenRouter, Groq, Google AI Studio…</span>
        ) : (
          <span>
            Claves de {status.keys.length} cuenta(s): <span className="text-zinc-200">{platforms.join(', ')}</span>
          </span>
        )}
      </div>
      {(status.error || error) && <p className="text-[11px] text-red-300">{error ?? status.error}</p>}
      {status.version && (
        <p className="text-[10px] text-zinc-600">
          v{status.version} · {status.commit?.slice(0, 7)} · puerto {status.port ?? '—'}
        </p>
      )}
    </section>
  );
}
