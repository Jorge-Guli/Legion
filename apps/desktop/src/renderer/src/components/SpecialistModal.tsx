import { useEffect, useMemo, useState } from 'react';
import type {
  AgentProfile,
  AgentProvider,
  EndpointPreset,
  Specialist,
  SpecialistPermissionMode,
} from '@legion/shared';
import { AGENT_TEMPLATES } from '@legion/shared';
import { Loader2, Sparkles, X } from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';
import { isVisibleAgent } from '../lib/features';

interface SpecialistModalProps {
  isOpen: boolean;
  specialist?: Specialist | null;
  onClose: () => void;
}

const PROVIDER_LABEL: Record<AgentProvider, string> = {
  antigravity: 'Antigravity',
  claude: 'Claude',
  opencode: 'OpenCode',
  mock: 'Mock',
};

const ENDPOINT_PRESET_LABEL: Record<EndpointPreset, string> = {
  legion_free_pool: 'Free Pool',
  freellmapi: 'FreeLLMAPI',
  ollama: 'Ollama',
  ollama_cloud: 'Ollama Cloud',
  openrouter: 'OpenRouter',
  huggingface: 'HuggingFace',
  kilocode: 'Kilo Code',
  opencode_zen: 'OpenCode Zen',
  deepseek: 'DeepSeek',
  groq: 'Groq',
  cerebras: 'Cerebras',
  google_ai_studio: 'AI Studio',
  github_models: 'GitHub Models',
  nvidia_nim: 'NVIDIA NIM',
  mistral: 'Mistral',
  custom: 'API /v1',
};

function formatAccountLabel(account: AgentProfile): string {
  const provider = account.endpointPreset
    ? ENDPOINT_PRESET_LABEL[account.endpointPreset]
    : account.baseUrl
      ? 'API /v1'
      : PROVIDER_LABEL[account.provider];
  return `${account.name} (${provider})`;
}

export function SpecialistModal({ isOpen, specialist, onClose }: SpecialistModalProps) {
  const allAgents = useLegionStore((s) => s.agents);
  const agents = useMemo(
    () => allAgents.filter((a) => isVisibleAgent(a) || a.id === specialist?.accountId),
    [allAgents, specialist?.accountId]
  );
  const cliModels = useLegionStore((s) => s.cliModels);
  const createSpecialist = useLegionStore((s) => s.createSpecialist);
  const updateSpecialist = useLegionStore((s) => s.updateSpecialist);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);

  const isEditing = Boolean(specialist);
  const [templateSlug, setTemplateSlug] = useState('');
  const [allProjects, setAllProjects] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [accountId, setAccountId] = useState('');
  const [modelOverride, setModelOverride] = useState('');
  const [permissionMode, setPermissionMode] = useState<SpecialistPermissionMode>('acceptEdits');
  const [useWorktree, setUseWorktree] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (specialist) {
      setName(specialist.name);
      setDescription(specialist.description);
      setAccountId(specialist.accountId);
      setModelOverride(specialist.modelOverride ?? '');
      setPermissionMode(specialist.permissionMode);
      setUseWorktree(specialist.useWorktree);
      setEnabled(specialist.enabled);
      setSystemPrompt(specialist.systemPrompt);
      setAllProjects(specialist.workspaceId === null);
    } else {
      setName('');
      setDescription('');
      setAccountId(agents[0]?.id ?? '');
      setModelOverride('');
      setPermissionMode('acceptEdits');
      setUseWorktree(false);
      setEnabled(true);
      setSystemPrompt('');
      setTemplateSlug('');
      setAllProjects(false);
    }
    setLocalError(null);
  }, [isOpen, specialist, agents]);

  if (!isOpen) return null;

  const effectiveAccountId = accountId || agents[0]?.id || '';
  const selectedAccount = agents.find((a) => a.id === effectiveAccountId);
  const overrideSuggestions = selectedAccount
    ? (cliModels[selectedAccount.provider] ?? []).slice(0, 8)
    : [];

  const applyTemplate = (slugValue: string) => {
    setTemplateSlug(slugValue);
    const tpl = AGENT_TEMPLATES.find((t) => t.slug === slugValue);
    if (!tpl) return;
    if (!name.trim()) setName(tpl.name);
    setDescription(tpl.description);
    setSystemPrompt(tpl.systemPrompt);
    setPermissionMode(tpl.permissionMode);
    setUseWorktree(tpl.useWorktree);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();

    if (!cleanName) {
      setLocalError('El nombre del agente es obligatorio.');
      return;
    }
    if (!effectiveAccountId) {
      setLocalError('Seleccioná una cuenta para este agente.');
      return;
    }

    setLocalError(null);
    setSubmitting(true);
    try {
      if (specialist) {
        await updateSpecialist(specialist.id, {
          name: cleanName,
          description: description.trim(),
          systemPrompt: systemPrompt.trim(),
          accountId: effectiveAccountId,
          modelOverride: modelOverride.trim() || null,
          permissionMode,
          useWorktree,
          enabled,
        });
      } else {
        await createSpecialist({
          name: cleanName,
          description: description.trim(),
          systemPrompt: systemPrompt.trim(),
          workspaceId: allProjects ? null : activeWorkspaceId,
          accountId: effectiveAccountId,
          modelOverride: modelOverride.trim() || null,
          permissionMode,
          useWorktree,
          enabled,
        });
      }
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
      aria-label={isEditing ? 'Editar agente' : 'Nuevo agente'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {isEditing
                ? `Editar agente: ${specialist?.name}`
                : 'Nuevo agente'}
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

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 p-5">
          {localError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {localError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Nombre</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Claude 1, Dev, Revisor"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {!isEditing && (
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Plantilla (opcional)
                </label>
                <select
                  value={templateSlug}
                  onChange={(e) => applyTemplate(e.target.value)}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">Sin plantilla (agente genérico)</option>
                  {AGENT_TEMPLATES.map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Descripción (opcional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ej. Analiza métricas SQL, CSVs y genera reportes ejecutivos sin editar código."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Cuenta LLM asignada
              </label>
              <select
                value={effectiveAccountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {formatAccountLabel(a)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Override de modelo (opcional)
              </label>
              <input
                type="text"
                value={modelOverride}
                onChange={(e) => setModelOverride(e.target.value)}
                placeholder="Vacío = modelo por defecto del CLI"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              {overrideSuggestions.length > 0 && (
                <div className="mt-1.5 flex max-h-16 flex-wrap gap-1 overflow-y-auto">
                  {overrideSuggestions.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setModelOverride(m.id)}
                      title={m.id}
                      className={`rounded border px-1.5 py-0.5 text-[10px] transition ${
                        modelOverride === m.id
                          ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Modo de permisos
              </label>
              <select
                value={permissionMode}
                onChange={(e) =>
                  setPermissionMode(e.target.value as SpecialistPermissionMode)
                }
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="plan">Solo planificar / investigar (plan)</option>
                <option value="acceptEdits">Editar archivos (acceptEdits)</option>
              </select>
            </div>

            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={useWorktree}
                  onChange={(e) => setUseWorktree(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-950 text-indigo-500 focus:ring-indigo-500"
                />
                <span>Aislar en Git Worktree (recomendado si hay varios agentes editando)</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-950 text-indigo-500 focus:ring-indigo-500"
              />
              <span>Habilitado</span>
            </label>
            {!isEditing && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={allProjects}
                  onChange={(e) => setAllProjects(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-950 text-indigo-500 focus:ring-indigo-500"
                />
                <span>Disponible en todos los proyectos</span>
              </label>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Instrucciones (opcional)
            </label>
            <textarea
              rows={5}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="Vacío = agente genérico, como hablar directo con el CLI."
              className="w-full resize-y rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-[11px] leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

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
              disabled={submitting || !effectiveAccountId}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEditing ? 'Guardar cambios' : 'Crear agente'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
