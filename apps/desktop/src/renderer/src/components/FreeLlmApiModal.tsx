import { useEffect, useState } from 'react';
import type { FreeLlmApiStatus } from '@legion/shared';
import { Loader2, RotateCcw, ShieldAlert, Sparkles, X } from 'lucide-react';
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
 * Configuración de la cuenta "Gratis (FreeLLMAPI)", en un modal como el de las demás cuentas. FreeLLMAPI corre dentro
 * de Legion y junta las capas gratis de las cuentas de agregador (sus claves le llegan solas); la única opción es sumar
 * o no los proveedores que no piden clave, y se aplica al guardar.
 */
export function FreeLlmApiModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [status, setStatus] = useState<FreeLlmApiStatus | null | undefined>(undefined);
  const [keyless, setKeyless] = useState(false);
  const [busy, setBusy] = useState<'restart' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    let first = true;
    setError(null);
    const load = () =>
      api
        .getFreeLlmApiStatus()
        .then((s) => {
          if (!alive) return;
          setStatus(s);
          // El borrador arranca con lo guardado; después lo maneja el usuario hasta que guarde o cancele.
          if (first && s) setKeyless(s.keyless.enabled);
          first = false;
        })
        .catch(() => alive && setStatus(null));
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Antes que la pantalla de Configuración (fase de captura), para que Esc cierre solo el modal.
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const restart = async () => {
    setBusy('restart');
    setError(null);
    try {
      setStatus(await api.restartFreeLlmApi());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const changed = Boolean(status) && keyless !== status!.keyless.enabled;

  const save = async () => {
    if (!changed) return onClose();
    setBusy('save');
    setError(null);
    try {
      setStatus(await api.setFreeLlmApiKeyless(keyless));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cuenta Gratis (FreeLLMAPI)"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-300" />
            <h2 className="text-sm font-semibold text-zinc-100">Cuenta Gratis (FreeLLMAPI)</h2>
            {status && <span className={`text-[11px] ${STATE_CLASS[status.state]}`}>{STATE_LABEL[status.state]}</span>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal"
            className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {status === undefined && (
          <div className="flex items-center gap-2 p-5 text-xs text-zinc-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Consultando FreeLLMAPI…
          </div>
        )}
        {status === null && <p className="p-5 text-xs text-zinc-400">FreeLLMAPI está desactivado en este daemon.</p>}

        {status && (
          <div className="space-y-4 p-5">
            <p className="text-xs leading-relaxed text-zinc-400">
              Viene con Legion y no hace falta configurarla: usala en una sesión con el modelo{' '}
              <code className="text-zinc-300">auto</code>. Junta las capas gratis de tus cuentas de agregador y, si un
              servicio se queda sin cuota, pasa solo a otro. No se puede borrar ni renombrar.
            </p>

            <section className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Cuentas que la alimentan</h3>
              {status.keys.length === 0 ? (
                <p className="text-xs leading-relaxed text-zinc-400">
                  Todavía ninguna. Agregá una cuenta de Groq, Google AI Studio, OpenRouter, Cerebras, Mistral… con su
                  clave gratis (<span className="text-zinc-300">+ Agregar cuenta</span>): le llega sola. Sin ninguna,
                  solo quedan los proveedores sin clave, que suelen estar saturados.
                </p>
              ) : (
                <ul className="space-y-0.5 text-xs text-zinc-300">
                  {status.keys.map((k) => (
                    <li key={k.accountId} className="flex justify-between gap-2">
                      <span className="truncate">{k.accountName}</span>
                      <span className="shrink-0 text-zinc-500">{label(k.platform)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5">
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={keyless}
                  disabled={busy !== null || status.state === 'missing'}
                  onChange={(e) => setKeyless(e.target.checked)}
                />
                <span className="space-y-1">
                  <span className="block text-xs font-medium text-zinc-200">Sumar proveedores que no piden clave</span>
                  <span className="flex gap-1 text-[11px] leading-relaxed text-amber-200/80">
                    <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>
                      Sirven sin cuenta, pero quien los corre ve lo que mandás (AI Horde, por ejemplo, es una red de
                      voluntarios). No los actives para código o datos privados.
                    </span>
                  </span>
                </span>
              </label>
              {status.keyless.enabled && status.keyless.active.length > 0 && (
                <p className="text-[11px] text-zinc-500">Prendidos: {status.keyless.active.map(label).join(', ')}</p>
              )}
              {status.keyless.enabled && status.keyless.active.length === 0 && status.state === 'running' && (
                <p className="text-[11px] text-zinc-500">
                  FreeLLMAPI todavía no recibió su catálogo con proveedores sin clave: aparecen solos más adelante.
                </p>
              )}
            </section>

            {status.keys.length === 0 && !keyless && status.state === 'running' && (
              <p className="text-xs text-amber-200/90">
                Sin cuentas ni proveedores sin clave, la cuenta Gratis no tiene modelos.
              </p>
            )}
            {(status.error || error) && <p className="text-xs text-red-300">{error ?? status.error}</p>}

            <div className="flex items-center justify-between gap-2 border-t border-zinc-800 pt-3">
              <div className="flex items-center gap-3">
                {status.state !== 'missing' && (
                  <button
                    type="button"
                    onClick={() => void restart()}
                    disabled={busy !== null || status.state === 'starting'}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-2 text-xs text-zinc-300 transition hover:bg-zinc-900 disabled:opacity-40"
                  >
                    {busy === 'restart' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                    <span>Reiniciar</span>
                  </button>
                )}
                {status.version && (
                  <span className="text-[10px] text-zinc-600">
                    v{status.version} · {status.commit?.slice(0, 7)} · puerto {status.port ?? '—'} · MIT
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-900"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={!changed || busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busy === 'save' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Guardar cambios</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
