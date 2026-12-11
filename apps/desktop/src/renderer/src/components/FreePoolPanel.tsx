import { useMemo, useState } from 'react';
import {
  ENDPOINT_PRESETS,
  type EndpointPreset,
  type RouterProviderEntry,
  type RouterStrategy,
} from '@legion/shared';
import {
  Check,
  Copy,
  Flame,
  Loader2,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Trash2,
  Zap,
} from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';
import { FreeLlmApiCard } from './FreeLlmApiCard';

const POOL_PRESET_GROUPS: Array<{ label: string; presets: EndpointPreset[] }> = [
  {
    label: 'Locales y Router Externo',
    presets: ['ollama', 'freellmapi'],
  },
  {
    label: 'Agregadores Cloud',
    presets: ['openrouter', 'ollama_cloud', 'kilocode', 'huggingface', 'opencode_zen'],
  },
  {
    label: 'APIs Free / Directas',
    presets: [
      'google_ai_studio',
      'groq',
      'cerebras',
      'github_models',
      'nvidia_nim',
      'mistral',
      'deepseek',
      'custom',
    ],
  },
];

const STRATEGY_OPTIONS: Array<{ id: RouterStrategy; label: string }> = [
  { id: 'priority', label: 'Prioridad' },
  { id: 'fastest', label: 'Más rápido' },
  { id: 'balanced', label: 'Balanceado' },
];

function isCoolingDown(provider: RouterProviderEntry): boolean {
  if (!provider.cooldownUntil) return false;
  const ts = Date.parse(provider.cooldownUntil);
  return !Number.isNaN(ts) && ts > Date.now();
}

function formatCooldownRemaining(cooldownUntil: string | null): string {
  if (!cooldownUntil) return '';
  const diffSec = Math.max(0, Math.ceil((Date.parse(cooldownUntil) - Date.now()) / 1000));
  return `${diffSec}s`;
}

export function FreePoolPanel() {
  const routerStatus = useLegionStore((s) => s.routerStatus);
  const loadRouterStatus = useLegionStore((s) => s.loadRouterStatus);
  const addRouterProvider = useLegionStore((s) => s.addRouterProvider);
  const updateRouterProvider = useLegionStore((s) => s.updateRouterProvider);
  const deleteRouterProvider = useLegionStore((s) => s.deleteRouterProvider);
  const setRouterStrategy = useLegionStore((s) => s.setRouterStrategy);
  const resetRouterCooldown = useLegionStore((s) => s.resetRouterCooldown);
  const discoverProviderModels = useLegionStore((s) => s.discoverProviderModels);

  const apiBase =
    (typeof window !== 'undefined' && window.legion?.apiUrl) || 'http://127.0.0.1:4780';
  const poolEndpointUrl = `${apiBase.replace(/\/$/, '')}/v1`;

  const providers = routerStatus?.providers ?? [];
  const strategy: RouterStrategy = routerStatus?.strategy ?? 'priority';

  const healthyCount = useMemo(
    () => providers.filter((p) => p.enabled && !isCoolingDown(p)).length,
    [providers]
  );
  const coolingCount = useMemo(
    () => providers.filter((p) => p.enabled && isCoolingDown(p)).length,
    [providers]
  );

  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showAddForm, setShowAddForm] = useState(providers.length === 0);

  const [preset, setPreset] = useState<EndpointPreset>('groq');
  const [name, setName] = useState(ENDPOINT_PRESETS.groq.label);
  const [baseUrl, setBaseUrl] = useState(ENDPOINT_PRESETS.groq.baseUrl);
  const [model, setModel] = useState(ENDPOINT_PRESETS.groq.defaultModel);
  const [apiKey, setApiKey] = useState('');
  const [priority, setPriority] = useState('10');

  const [discovering, setDiscovering] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [discoverMsg, setDiscoverMsg] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingHasKey, setEditingHasKey] = useState(false);

  const presetMeta = ENDPOINT_PRESETS[preset];

  const handleCopyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(poolEndpointUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadRouterStatus();
    } finally {
      setRefreshing(false);
    }
  };

  const handlePresetChange = (next: EndpointPreset) => {
    const meta = ENDPOINT_PRESETS[next];
    setPreset(next);
    setName(meta.label);
    setBaseUrl(meta.baseUrl);
    setModel(meta.defaultModel);
    setDiscoveredModels([]);
    setDiscoverMsg(null);
  };

  const handleDiscover = async () => {
    const trimmedUrl = baseUrl.trim();
    if (!trimmedUrl || discovering) return;
    setDiscovering(true);
    setDiscoverMsg(null);
    try {
      const res = await discoverProviderModels(trimmedUrl, apiKey.trim() || undefined);
      if (res.models.length > 0) {
        setDiscoveredModels(res.models);
        setDiscoverMsg({
          ok: true,
          text: `${res.models.length} modelos detectados.`,
        });
      } else {
        setDiscoveredModels([]);
        setDiscoverMsg({
          ok: false,
          text: res.error || 'No se detectaron modelos en ese endpoint.',
        });
      }
    } catch (err) {
      setDiscoveredModels([]);
      setDiscoverMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Error consultando modelos.',
      });
    } finally {
      setDiscovering(false);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setEditingHasKey(false);
    setApiKey('');
    setDiscoveredModels([]);
    setDiscoverMsg(null);
    setShowAddForm(false);
  };

  const handleStartEdit = (entry: RouterProviderEntry) => {
    setEditingId(entry.id);
    setEditingHasKey(entry.hasApiKey);
    setPreset(entry.preset);
    setName(entry.name);
    setBaseUrl(entry.baseUrl);
    setModel(entry.model);
    setPriority(String(entry.priority));
    setApiKey('');
    setDiscoveredModels([]);
    setDiscoverMsg(null);
    setShowAddForm(true);
  };

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !baseUrl.trim() || !model.trim() || submitting) return;
    const parsedPriority = Number.parseInt(priority, 10);
    setSubmitting(true);
    try {
      if (editingId) {
        // apiKey vacía = conservar la key cifrada actual.
        await updateRouterProvider(editingId, {
          name: name.trim(),
          preset,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          priority: Number.isFinite(parsedPriority) ? parsedPriority : 10,
        });
      } else {
        await addRouterProvider({
          name: name.trim(),
          preset,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          apiKey: apiKey.trim() || null,
          enabled: true,
          priority: Number.isFinite(parsedPriority) ? parsedPriority : 10,
        });
      }
      resetForm();
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleEnabled = async (entry: RouterProviderEntry) => {
    setBusyId(entry.id);
    try {
      await updateRouterProvider(entry.id, { enabled: !entry.enabled });
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setBusyId(null);
    }
  };

  const handleResetCooldown = async (id: string) => {
    setBusyId(id);
    try {
      await resetRouterCooldown(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    const target = providers.find((p) => p.id === id);
    if (!window.confirm(`¿Sacar "${target?.name ?? 'modelo'}" de Modelos gratis?`)) return;
    setBusyId(id);
    try {
      await deleteRouterProvider(id);
      if (editingId === id) resetForm();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col divide-y divide-zinc-800/80 overflow-y-auto">
      <FreeLlmApiCard />
      {/* Header + Endpoint */}
      <section className="shrink-0 space-y-2.5 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5 text-emerald-400" />
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
              Modelos gratis
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (showAddForm) resetForm();
                else setShowAddForm(true);
              }}
              className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/25"
            >
              <Plus className="h-3 w-3" />
              <span>{showAddForm ? 'Cerrar' : 'Agregar API'}</span>
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-950/90 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-medium text-zinc-400">
              Endpoint integrado (`/v1` auto-failover):
            </span>
            <div className="flex items-center gap-1.5 text-[10px]">
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-medium text-emerald-300">
                {healthyCount} activos
              </span>
              {coolingCount > 0 && (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-medium text-amber-300">
                  {coolingCount} en cooldown
                </span>
              )}
            </div>
          </div>

          <div className="mt-1.5 flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-emerald-300">
              {poolEndpointUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyEndpoint()}
              title="Copiar URL del pool"
              className="rounded border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-300 transition hover:bg-zinc-800"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
          <p className="mt-1 text-[10px] text-zinc-500">
            Lo usa la cuenta <span className="text-zinc-300">Modelos gratis</span> con el modelo <code>auto</code>.
          </p>
        </div>

        <div className="rounded-lg border border-indigo-500/20 bg-indigo-950/15 p-2.5 text-[10px] text-zinc-300">
          <p className="font-semibold text-indigo-200">¿Cómo funciona?</p>
          <ol className="mt-1 list-inside list-decimal space-y-0.5 text-zinc-400">
            <li>Agregá una cuenta de tipo <strong className="text-zinc-200">Agregador o API</strong> (OpenRouter, Kilo, Groq, Ollama…) con tu clave.</li>
            <li>En una sesión con esa cuenta, elegí un modelo gratis y tocá <strong className="text-zinc-200">Sumar a Modelos gratis</strong>.</li>
            <li>Usá la cuenta <strong className="text-zinc-200">Modelos gratis</strong>: si un modelo se queda sin cuota o falla, pasa al siguiente.</li>
          </ol>
        </div>

        {/* Strategy Selector */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-zinc-400">Estrategia:</span>
          <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
            {STRATEGY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => void setRouterStrategy(opt.id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  strategy === opt.id
                    ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-500/40'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Quick Add Provider Form */}
      {showAddForm && (
        <section className="shrink-0 bg-zinc-900/40 p-3">
          <form onSubmit={(e) => void handleAddProvider(e)} className="space-y-2.5">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[10px] font-medium text-zinc-400">
                  Preset de proveedor
                </label>
                <select
                  value={preset}
                  onChange={(e) => handlePresetChange(e.target.value as EndpointPreset)}
                  className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                >
                  {POOL_PRESET_GROUPS.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.presets.map((pid) => (
                        <option key={pid} value={pid}>
                          {ENDPOINT_PRESETS[pid].label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-medium text-zinc-400">
                  Prioridad
                </label>
                <input
                  type="number"
                  min={0}
                  max={999}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[10px] font-medium text-zinc-400">
                  Nombre en el Pool
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Groq Free #1"
                  className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-medium text-zinc-400">
                  API Key
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    editingId && editingHasKey
                      ? 'Dejar vacío para conservar la actual'
                      : presetMeta.requiresApiKey
                        ? 'Cifrada con AES-256-GCM'
                        : 'Opcional para Ollama local'
                  }
                  className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[10px] font-medium text-zinc-400">
                Base URL
              </label>
              <input
                type="url"
                required
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-[10px] font-medium text-zinc-400">
                  Modelo objetivo
                </label>
                <button
                  type="button"
                  disabled={!baseUrl.trim() || discovering}
                  onClick={() => void handleDiscover()}
                  className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                >
                  {discovering ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  <span>Detectar modelos</span>
                </button>
              </div>
              <input
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              />

              {discoverMsg && (
                <p
                  className={`mt-1 text-[10px] ${
                    discoverMsg.ok ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {discoverMsg.text}
                </p>
              )}

              {discoveredModels.length > 0 && (
                <div className="mt-1.5 flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                  {discoveredModels.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setModel(m)}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                        model === m
                          ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!name.trim() || !baseUrl.trim() || !model.trim() || submitting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:opacity-40"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              <span>{editingId ? 'Guardar cambios' : 'Sumar a Modelos gratis'}</span>
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="w-full rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                Cancelar edición
              </button>
            )}
          </form>
        </section>
      )}

      {/* Live Providers List */}
      <section className="flex-1 space-y-2 p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Proveedores en el Pool ({providers.length})
          </span>
        </div>

        {providers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-950/50 p-4 text-center text-xs text-zinc-500">
            Todavía no hay modelos. Sumalos desde una sesión con una cuenta de tipo Agregador o API, o con Agregar API.
          </div>
        ) : (
          <div className="space-y-2">
            {providers.map((entry) => {
              const cooling = isCoolingDown(entry);
              const isBusy = busyId === entry.id;
              const presetLabel = ENDPOINT_PRESETS[entry.preset]?.label ?? entry.preset;

              return (
                <div
                  key={entry.id}
                  className={`rounded-xl border p-2.5 text-xs transition ${
                    !entry.enabled
                      ? 'border-zinc-800/70 bg-zinc-950/40 opacity-60'
                      : cooling
                        ? 'border-amber-500/40 bg-amber-950/20'
                        : 'border-zinc-800 bg-zinc-950/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-semibold text-zinc-100">
                          {entry.name}
                        </span>
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                          {presetLabel}
                        </span>
                        <span className="rounded border border-zinc-700/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                          P{entry.priority}
                        </span>
                      </div>
                    </div>

                    {!entry.enabled ? (
                      <span className="shrink-0 rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400">
                        Pausado
                      </span>
                    ) : cooling ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                        <Flame className="h-2.5 w-2.5" />
                        Cooldown {formatCooldownRemaining(entry.cooldownUntil)}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        Activo
                      </span>
                    )}
                  </div>

                  <p className="mt-1 truncate font-mono text-[11px] text-sky-300">
                    {entry.model}
                  </p>
                  <p className="truncate font-mono text-[10px] text-zinc-500">
                    {entry.baseUrl} · {entry.agentId ? 'clave de la cuenta' : entry.hasApiKey ? 'Key cifrada' : 'Sin key'}
                  </p>

                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-zinc-800/70 pt-2 text-[10px] text-zinc-400">
                    <div className="flex items-center gap-2.5 font-mono">
                      <span>Req: {entry.requestCount}</span>
                      <span className={entry.errorCount > 0 ? 'text-rose-400' : ''}>
                        Err: {entry.errorCount}
                      </span>
                      <span>
                        Lat:{' '}
                        {entry.avgLatencyMs !== null
                          ? `${Math.round(entry.avgLatencyMs)}ms`
                          : '—'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      {cooling && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResetCooldown(entry.id)}
                          title="Resetear cooldown 429"
                          className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Reset</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStartEdit(entry)}
                        title="Editar proveedor"
                        className="rounded border border-zinc-700/80 bg-zinc-900 p-1 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleEnabled(entry)}
                        title={entry.enabled ? 'Deshabilitar proveedor' : 'Habilitar proveedor'}
                        className="rounded border border-zinc-700/80 bg-zinc-900 p-1 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40"
                      >
                        <Power
                          className={`h-3 w-3 ${
                            entry.enabled ? 'text-emerald-400' : 'text-zinc-500'
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(entry.id)}
                        title="Eliminar del pool"
                        className="rounded border border-zinc-700/80 bg-zinc-900 p-1 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {entry.lastError && (
                    <p className="mt-1.5 truncate rounded border border-rose-500/30 bg-rose-950/30 px-2 py-1 text-[10px] text-rose-200">
                      {entry.lastError}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
