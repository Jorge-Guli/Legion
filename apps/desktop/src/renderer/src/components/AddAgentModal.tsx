import { useEffect, useState } from 'react';
import {
  ENDPOINT_PRESETS,
  type AgentProfile,
  type AgentProvider,
  type CliModelOption,
  type EndpointPreset,
} from '@legion/shared';
import { KeyRound, Loader2, RefreshCw, Server, UserPlus, X } from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';
import { SHOW_LOCAL_ROUTERS } from '../lib/features';

interface AddAgentModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Si se provee, el modal edita esta cuenta (solo cuentas /v1 / OpenCode). */
  agent?: AgentProfile | null;
}

type SelectableProvider = Exclude<AgentProvider, 'mock'>;

const PROVIDER_OPTIONS: Array<{
  id: SelectableProvider;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    subtitle: 'Gemini CLI (agy)',
  },
  {
    id: 'claude',
    label: 'Claude Code',
    subtitle: 'Suscripción aislada (CLAUDE_CONFIG_DIR)',
  },
  {
    id: 'codex',
    label: 'Codex',
    subtitle: 'Suscripción ChatGPT (CODEX_HOME)',
  },
  ...(SHOW_LOCAL_ROUTERS
    ? [
        {
          id: 'qwen' as const,
          label: 'Agregador o API (/v1)',
          subtitle: 'OpenRouter, Kilo, Groq, Ollama… con tu clave (corre con Qwen Code, incluido en Legion)',
        },
      ]
    : []),
];

const ENDPOINT_GROUPS: Array<{ title: string; presets: EndpointPreset[] }> = [
  {
    title: 'Locales',
    presets: ['ollama'],
  },
  {
    title: 'Agregadores Cloud',
    presets: ['openrouter', 'ollama_cloud', 'kilocode', 'huggingface', 'opencode_zen'],
  },
  {
    title: 'APIs Free / Directas',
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

const PRESET_BUTTON_LABEL: Record<EndpointPreset, string> = {
  ollama: 'Ollama Local',
  freellmapi: 'FreeLLMAPI (integrado)',
  openrouter: 'OpenRouter',
  ollama_cloud: 'Ollama Cloud',
  kilocode: 'Kilo Code',
  huggingface: 'Hugging Face',
  opencode_zen: 'OpenCode Zen',
  google_ai_studio: 'Google AI Studio',
  groq: 'Groq',
  cerebras: 'Cerebras',
  github_models: 'GitHub Models',
  nvidia_nim: 'NVIDIA NIM',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  custom: 'Custom /v1',
};

function pickDefaultModel(models: CliModelOption[]): string | null {
  const ranked = models.find((m) => m.free && m.tools) ?? models.find((m) => m.free && m.tools !== false) ?? models[0];
  return ranked?.id ?? null;
}

export function AddAgentModal({ isOpen, onClose, agent = null }: AddAgentModalProps) {
  const isEdit = agent !== null;
  const updateAgent = useLegionStore((s) => s.updateAgent);
  const clis = useLegionStore((s) => s.clis);
  const loading = useLegionStore((s) => s.loading);
  const addAgent = useLegionStore((s) => s.addAgent);
  const discoverProviderModels = useLegionStore((s) => s.discoverProviderModels);

  const [provider, setProvider] = useState<SelectableProvider>('claude');
  const [name, setName] = useState('');
  const [configDir, setConfigDir] = useState('');
  const [oauthLaunched, setOauthLaunched] = useState(false);

  const [endpointPreset, setEndpointPreset] =
    useState<EndpointPreset>('openrouter');
  const [baseUrl, setBaseUrl] = useState(ENDPOINT_PRESETS.openrouter.baseUrl);
  const [apiKey, setApiKey] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<CliModelOption[]>([]);
  const [discoverFeedback, setDiscoverFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);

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

  useEffect(() => {
    if (!isOpen) return;
    if (!agent) {
      setName('');
      setApiKey('');
      return;
    }
    setProvider(agent.provider === 'mock' ? 'qwen' : agent.provider);
    setName(agent.name);
    setConfigDir(agent.configDir ?? '');
    setEndpointPreset(agent.endpointPreset ?? 'custom');
    setBaseUrl(agent.baseUrl ?? '');
    setApiKey('');
    setDiscoverFeedback(null);
  }, [isOpen, agent]);

  if (!isOpen) return null;

  const activePresetMeta = ENDPOINT_PRESETS[endpointPreset];

  const handleProviderChange = (next: SelectableProvider) => {
    setProvider(next);
    if (next === 'qwen') {
      setBaseUrl(ENDPOINT_PRESETS[endpointPreset].baseUrl);
    }
    setOauthLaunched(false);
    setDiscoverFeedback(null);
  };

  const handleSelectEndpointPreset = (presetId: EndpointPreset) => {
    const preset = ENDPOINT_PRESETS[presetId];
    setEndpointPreset(presetId);
    setBaseUrl(preset.baseUrl);
    setDiscoverFeedback(null);
  };

  const handleDiscoverModels = async () => {
    const trimmedUrl = baseUrl.trim();
    if (!trimmedUrl || discovering) return;
    setDiscovering(true);
    setDiscoverFeedback(null);
    try {
      const res = await discoverProviderModels(trimmedUrl, apiKey.trim() || undefined);
      if (res.models.length > 0) {
        const details = res.details ?? [];
        const free = details.filter((m) => m.free).length;
        setDiscovered(details);
        setDiscoverFeedback({
          ok: true,
          text: `${res.models.length} modelos detectados${free ? `, ${free} gratis` : ''}. Elegís el modelo en cada sesión.`,
        });
      } else {
        setDiscoverFeedback({
          ok: false,
          text: res.error || 'No se encontraron modelos en ese endpoint.',
        });
      }
    } catch (err) {
      setDiscoverFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'No se pudo consultar el endpoint.',
      });
    } finally {
      setDiscovering(false);
    }
  };

  const handleOAuthLogin = async () => {
    if (provider === 'codex') {
      // Sin carpeta: login en el perfil por defecto (~/.codex).
      await window.legion?.loginCodexProfile?.(configDir.trim());
      setOauthLaunched(true);
      return;
    }
    const targetDir = configDir.trim() || '~/.claude-nuevo';
    if (!configDir.trim()) {
      setConfigDir(targetDir);
    }
    await window.legion?.loginClaudeProfile?.(targetDir);
    setOauthLaunched(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    if (provider === 'qwen' && !baseUrl.trim()) return;
    setSubmitting(true);
    try {
      if (agent) {
        // apiKey vacío = conservar la actual.
        await updateAgent(
          agent.id,
          agent.provider === 'qwen'
            ? {
                name: name.trim(),
                baseUrl: baseUrl.trim() || null,
                endpointPreset,
                ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
              }
            : { name: name.trim() }
        );
        setApiKey('');
        onClose();
        return;
      }
      await addAgent({
        name: name.trim(),
        provider,
        configDir: provider === 'claude' || provider === 'codex' ? configDir.trim() || null : null,
        baseUrl: provider === 'qwen' ? baseUrl.trim() || null : null,
        apiKey: provider === 'qwen' ? apiKey.trim() || null : null,
        endpointPreset: provider === 'qwen' ? endpointPreset : null,
        // Modelo por defecto de la conexión: el primero gratis que admite herramientas, si se consultó la lista.
        ...(provider === 'qwen' && pickDefaultModel(discovered) ? { model: pickDefaultModel(discovered)! } : {}),
      });
      setDiscovered([]);
      setName('');
      setConfigDir('');
      setApiKey('');
      setDiscoverFeedback(null);
      setOauthLaunched(false);
      onClose();
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Agregar cuenta o perfil de agente"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {isEdit ? `Editar cuenta: ${agent?.name}` : 'Conectar cuenta CLI (el modelo se elige en el agente)'}
            </h2>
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

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-5">
          {/* Provider */}
          <div className={isEdit ? 'hidden' : undefined}>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              Motor / Proveedor
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PROVIDER_OPTIONS.map((opt) => {
                const cliInfo = clis.find((c) => c.provider === opt.id);
                const selected = provider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleProviderChange(opt.id)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      selected
                        ? 'border-indigo-500/60 bg-indigo-950/30'
                        : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-zinc-100">
                        {opt.label}
                      </span>
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          cliInfo?.installed ? 'bg-emerald-400' : 'bg-zinc-600'
                        }`}
                        title={
                          cliInfo?.installed ? 'CLI instalado' : 'CLI no detectado'
                        }
                      />
                    </div>
                    <p className="mt-1 text-[10px] leading-tight text-zinc-400">
                      {opt.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 16 Grouped Presets + Discovery */}
          {provider === 'qwen' && (
            <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Server className="h-3.5 w-3.5 text-sky-400" />
                  <span className="text-xs font-medium text-zinc-200">
                    Endpoint OpenAI-compatible (`/v1`)
                  </span>
                </div>
                <span className="text-[10px] text-zinc-400">
                  Inyectado en memoria (sin tocar ~/.qwen)
                </span>
              </div>

              <div className="space-y-2.5">
                {ENDPOINT_GROUPS.map((group) => (
                  <div key={group.title}>
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      {group.title}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {group.presets.map((presetId) => {
                        const selected = endpointPreset === presetId;
                        return (
                          <button
                            key={presetId}
                            type="button"
                            onClick={() => handleSelectEndpointPreset(presetId)}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                              selected
                                ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                                : 'border-zinc-700/80 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                            }`}
                          >
                            {PRESET_BUTTON_LABEL[presetId]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    Base URL
                  </label>
                  <input
                    type="url"
                    required
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://localhost:11434/v1"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    API Key
                  </label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={
                      activePresetMeta.requiresApiKey
                        ? isEdit && agent?.hasApiKey
                          ? 'Dejar vacío para conservar la actual'
                          : 'Pega tu API Key'
                        : 'Opcional para Ollama / Pool local'
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] text-zinc-400">
                  {activePresetMeta.description}
                </span>
                <button
                  type="button"
                  disabled={!baseUrl.trim() || discovering}
                  onClick={() => void handleDiscoverModels()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-40"
                >
                  {discovering ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Probar conexión</span>
                </button>
              </div>

              {discoverFeedback && (
                <p
                  className={`rounded-md border px-2.5 py-1.5 text-[11px] ${
                    discoverFeedback.ok
                      ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                      : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                  }`}
                >
                  {discoverFeedback.text}
                </p>
              )}
            </div>
          )}

          {/* Nombre */}
          <div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Nombre del perfil
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  provider === 'claude'
                    ? 'Ej. Claude Cuenta 3'
                    : provider === 'codex'
                      ? 'Ej. Codex Trabajo'
                      : provider === 'antigravity'
                      ? 'Ej. Gemini Pro Respaldo'
                      : `Ej. ${PRESET_BUTTON_LABEL[endpointPreset]}`
                }
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

          </div>

          {/* Isolated CLAUDE_CONFIG_DIR + OAuth */}
          {(provider === 'claude' || provider === 'codex') && !isEdit && (
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-zinc-200">
                  {provider === 'codex' ? 'Directorio aislado (CODEX_HOME, opcional)' : 'Directorio aislado (CLAUDE_CONFIG_DIR)'}
                </label>
                <span className="text-[10px] text-zinc-400">
                  Multi-cuenta sin pisar sesiones
                </span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={configDir}
                  onChange={(e) => setConfigDir(e.target.value)}
                  placeholder={provider === 'codex' ? 'Vacío = ~/.codex · Ej. C:\\Users\\tu-usuario\\.codex-trabajo' : 'Ej. C:\\Users\\tu-usuario\\.claude-cuenta3'}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleOAuthLogin()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>Iniciar sesión OAuth</span>
                </button>
              </div>

              {oauthLaunched && (
                <p className="text-[11px] text-emerald-300">
                  {provider === 'codex'
                    ? 'Se abrió una terminal con `codex login`. Completá el login allí y luego guardá la cuenta.'
                    : 'Se abrió una terminal de Claude Code con ese directorio aislado. Completa el login OAuth allí y luego guarda la cuenta.'}
                </p>
              )}
            </div>
          )}

          {/* Footer */}
          <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-900"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={
                !name.trim() ||
                (provider === 'qwen' && !baseUrl.trim()) ||
                submitting ||
                loading
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEdit ? 'Guardar cambios' : 'Guardar cuenta'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}



