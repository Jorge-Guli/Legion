import { useState } from 'react';
import {
  ANTIGRAVITY_FALLBACK_MODELS,
  CLAUDE_DEFAULT_MODELS,
  ENDPOINT_PRESETS,
  type AgentProvider,
  type AgentRole,
  type CliModelOption,
  type EndpointPreset,
} from '@legion/shared';
import { KeyRound, Loader2, RefreshCw, Server, UserPlus, X } from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';

interface AddAgentModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type SelectableProvider = Exclude<AgentProvider, 'mock'>;

const PROVIDER_OPTIONS: Array<{
  id: SelectableProvider;
  label: string;
  subtitle: string;
  defaultModel: string;
  suggestions: string[];
}> = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    subtitle: 'Gemini CLI (agy)',
    defaultModel: 'gemini-4-neon-high',
    suggestions: ANTIGRAVITY_FALLBACK_MODELS.map((m) => m.id),
  },
  {
    id: 'claude',
    label: 'Claude Code',
    subtitle: 'Suscripción aislada (CLAUDE_CONFIG_DIR)',
    defaultModel: 'sonnet:high',
    suggestions: CLAUDE_DEFAULT_MODELS.map((m) => m.id),
  },
  {
    id: 'opencode',
    label: 'LLM Local / Agregador (/v1)',
    subtitle: 'Free Pool, Ollama, OpenRouter, Groq, DeepSeek — motor embebido',
    defaultModel: ENDPOINT_PRESETS.legion_free_pool.defaultModel,
    suggestions: [
      'auto',
      'opencode/deepseek-v4-pro',
      'opencode/deepseek-v4.1-flash-free',
      'qwen3.5',
      'deepseek/deepseek-r1:free',
      'llama-3.3-70b-versatile',
    ],
  },
];

const ENDPOINT_GROUPS: Array<{ title: string; presets: EndpointPreset[] }> = [
  {
    title: 'Pool integrado y Locales',
    presets: ['legion_free_pool', 'ollama', 'freellmapi'],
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
  legion_free_pool: 'FreeLLMAPI Integrado (Legion)',
  ollama: 'Ollama Local',
  freellmapi: 'FreeLLMAPI Externo (:3001)',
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

export function AddAgentModal({ isOpen, onClose }: AddAgentModalProps) {
  const clis = useLegionStore((s) => s.clis);
  const cliModels = useLegionStore((s) => s.cliModels);
  const refreshCliModels = useLegionStore((s) => s.refreshCliModels);
  const loading = useLegionStore((s) => s.loading);
  const addAgent = useLegionStore((s) => s.addAgent);
  const discoverProviderModels = useLegionStore((s) => s.discoverProviderModels);

  const [provider, setProvider] = useState<SelectableProvider>('claude');
  const [name, setName] = useState('');
  const [model, setModel] = useState('sonnet');
  const [role, setRole] = useState<AgentRole>('dev');
  const [configDir, setConfigDir] = useState('');
  const [oauthLaunched, setOauthLaunched] = useState(false);

  const [endpointPreset, setEndpointPreset] =
    useState<EndpointPreset>('legion_free_pool');
  const [baseUrl, setBaseUrl] = useState(ENDPOINT_PRESETS.legion_free_pool.baseUrl);
  const [apiKey, setApiKey] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [discoverFeedback, setDiscoverFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const selectedProviderMeta =
    PROVIDER_OPTIONS.find((p) => p.id === provider) ?? PROVIDER_OPTIONS[0];
  const activePresetMeta = ENDPOINT_PRESETS[endpointPreset];

  const handleProviderChange = (next: SelectableProvider) => {
    setProvider(next);
    const meta = PROVIDER_OPTIONS.find((p) => p.id === next);
    if (next === 'opencode') {
      const preset = ENDPOINT_PRESETS[endpointPreset];
      setBaseUrl(preset.baseUrl);
      setModel(preset.defaultModel);
    } else if (meta) {
      setModel(meta.defaultModel);
    }
    setOauthLaunched(false);
    setDiscoverFeedback(null);
  };

  const handleSelectEndpointPreset = (presetId: EndpointPreset) => {
    const preset = ENDPOINT_PRESETS[presetId];
    setEndpointPreset(presetId);
    setBaseUrl(preset.baseUrl);
    setModel(preset.defaultModel);
    setDiscoveredModels([]);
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
        setDiscoveredModels(res.models);
        setDiscoverFeedback({
          ok: true,
          text: `${res.models.length} modelos detectados (${
            res.source === 'ollama' ? 'Ollama /api/tags' : 'OpenAI /models'
          }).`,
        });
      } else {
        setDiscoveredModels([]);
        setDiscoverFeedback({
          ok: false,
          text: res.error || 'No se encontraron modelos en ese endpoint.',
        });
      }
    } catch (err) {
      setDiscoveredModels([]);
      setDiscoverFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'No se pudo consultar el endpoint.',
      });
    } finally {
      setDiscovering(false);
    }
  };

  const handleOAuthLogin = async () => {
    const targetDir = configDir.trim() || '~/.claude-nuevo';
    if (!configDir.trim()) {
      setConfigDir(targetDir);
    }
    await window.legion?.loginClaudeProfile?.(targetDir);
    setOauthLaunched(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !model.trim() || submitting) return;
    if (provider === 'opencode' && !baseUrl.trim()) return;
    setSubmitting(true);
    try {
      await addAgent({
        name: name.trim(),
        provider,
        model: model.trim(),
        configDir: provider === 'claude' ? configDir.trim() || null : null,
        baseUrl: provider === 'opencode' ? baseUrl.trim() || null : null,
        apiKey: provider === 'opencode' ? apiKey.trim() || null : null,
        endpointPreset: provider === 'opencode' ? endpointPreset : null,
        role,
      });
      setName('');
      setConfigDir('');
      setApiKey('');
      setDiscoveredModels([]);
      setDiscoverFeedback(null);
      setOauthLaunched(false);
      onClose();
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setSubmitting(false);
    }
  };

  const modelSuggestions: CliModelOption[] =
    provider === 'opencode' && discoveredModels.length > 0
      ? discoveredModels.map((id) => ({ id, label: id }))
      : provider !== 'opencode' && (cliModels[provider]?.length ?? 0) > 0
        ? cliModels[provider]
        : selectedProviderMeta.suggestions.map((id) => ({ id, label: id }));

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
              Agregar cuenta o modelo de agente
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
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              Motor / Proveedor
            </label>
            <div className="grid grid-cols-3 gap-2">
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
          {provider === 'opencode' && (
            <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Server className="h-3.5 w-3.5 text-sky-400" />
                  <span className="text-xs font-medium text-zinc-200">
                    Endpoint OpenAI-compatible (`/v1`)
                  </span>
                </div>
                <span className="text-[10px] text-zinc-400">
                  Inyectado en memoria (sin tocar ~/.config/opencode)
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
                        ? 'Pega tu API Key'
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
                  <span>Detectar modelos</span>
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

          {/* Name & Role */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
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
                    : provider === 'antigravity'
                      ? 'Ej. Gemini Pro Respaldo'
                      : `Ej. ${PRESET_BUTTON_LABEL[endpointPreset]}`
                }
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Rol inicial
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as AgentRole)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="dev">Dev</option>
                <option value="architect">Arquitecto</option>
                <option value="idle">Idle</option>
              </select>
            </div>
          </div>

          {/* Model */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="block text-xs font-medium text-zinc-300">
                Modelo
              </label>
              {provider === 'antigravity' && (
                <button
                  type="button"
                  onClick={() => void refreshCliModels()}
                  className="inline-flex items-center gap-1 text-[10px] text-indigo-300 transition hover:text-indigo-200"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Actualizar desde agy</span>
                </button>
              )}
            </div>
            <input
              type="text"
              required
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
            />
            <div className="mt-1.5 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {modelSuggestions.map((sug) => (
                <button
                  key={sug.id}
                  type="button"
                  onClick={() => setModel(sug.id)}
                  title={sug.id}
                  className={`rounded border px-2 py-0.5 text-[10px] transition ${
                    model === sug.id
                      ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {sug.label}
                </button>
              ))}
            </div>
          </div>

          {/* Isolated CLAUDE_CONFIG_DIR + OAuth */}
          {provider === 'claude' && (
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-zinc-200">
                  Directorio aislado (CLAUDE_CONFIG_DIR)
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
                  placeholder="Ej. C:\Users\tu-usuario\.claude-cuenta3"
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
                  Se abrió una terminal de Claude Code con ese directorio aislado.
                  Completa el login OAuth allí y luego guarda la cuenta.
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
                !model.trim() ||
                (provider === 'opencode' && !baseUrl.trim()) ||
                submitting ||
                loading
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Guardar cuenta</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
