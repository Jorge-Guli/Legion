import { useMemo, useState } from 'react';
import {
  ANTIGRAVITY_FALLBACK_MODELS,
  CLAUDE_DEFAULT_MODELS,
  type AgentProfile,
  type AgentProvider,
  type AgentStatus,
  type CliModelOption,
  type EndpointPreset,
  type Specialist,
} from '@legion/shared';
import {
  Crown,
  FolderPlus,
  FolderSearch,
  GitBranch,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';

interface SidebarProps {
  onOpenAddAgent: () => void;
  onOpenSpecialistModal: (specialist?: Specialist | null) => void;
}

const STATUS_DOT_CLASS: Record<AgentStatus, string> = {
  ready: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]',
  working: 'bg-amber-400 animate-pulse shadow-[0_0_6px_rgba(251,191,36,0.7)]',
  rate_limited: 'bg-orange-500',
  error: 'bg-rose-500',
};

const STATUS_LABEL: Record<AgentStatus, string> = {
  ready: 'Listo',
  working: 'Trabajando',
  rate_limited: 'Límite alcanzado',
  error: 'Error',
};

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

const MODEL_SUGGESTIONS: Partial<Record<AgentProvider, CliModelOption[]>> = {
  antigravity: ANTIGRAVITY_FALLBACK_MODELS,
  claude: CLAUDE_DEFAULT_MODELS,
  opencode: [
    { id: 'auto', label: 'Auto (Free Pool / Failover)' },
    { id: 'qwen3.5', label: 'qwen3.5' },
    { id: 'deepseek-chat', label: 'deepseek-chat' },
    { id: 'llama-3.3-70b-versatile', label: 'llama-3.3-70b-versatile' },
  ],
};

function formatAgentProvider(agent: AgentProfile): string {
  if (agent.endpointPreset) return ENDPOINT_PRESET_LABEL[agent.endpointPreset];
  if (agent.baseUrl) return 'API /v1';
  return PROVIDER_LABEL[agent.provider];
}

export function Sidebar({ onOpenAddAgent, onOpenSpecialistModal }: SidebarProps) {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const agents = useLegionStore((s) => s.agents);
  const specialists = useLegionStore((s) => s.specialists);
  const clis = useLegionStore((s) => s.clis);
  const cliModels = useLegionStore((s) => s.cliModels);
  const refreshCliModels = useLegionStore((s) => s.refreshCliModels);
  const loading = useLegionStore((s) => s.loading);
  const selectWorkspace = useLegionStore((s) => s.selectWorkspace);
  const addWorkspace = useLegionStore((s) => s.addWorkspace);
  const updateAgent = useLegionStore((s) => s.updateAgent);
  const switchSpecialistAccount = useLegionStore((s) => s.switchSpecialistAccount);
  const deleteSpecialist = useLegionStore((s) => s.deleteSpecialist);

  const [showManualWs, setShowManualWs] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [manualName, setManualName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const orderedSpecialists = useMemo(
    () =>
      specialists.slice().sort((a, b) => {
        if (a.isPrimary && !b.isPrimary) return -1;
        if (!a.isPrimary && b.isPrimary) return 1;
        return a.name.localeCompare(b.name);
      }),
    [specialists]
  );

  const specialistCountByAccount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const sp of specialists) {
      counts.set(sp.accountId, (counts.get(sp.accountId) ?? 0) + 1);
    }
    return counts;
  }, [specialists]);

  const handleAddWorkspaceClick = async () => {
    if (!window.legion?.selectFolder) {
      setShowManualWs((prev) => !prev);
      return;
    }
    let folder: string | null = null;
    try {
      folder = await window.legion.selectFolder();
    } catch {
      setShowManualWs(true);
      return;
    }
    if (!folder) return;
    try {
      await addWorkspace(folder);
    } catch {
      // Error surfaced via store.error banner
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualPath.trim();
    if (!trimmed) return;
    try {
      await addWorkspace(trimmed, manualName.trim() || undefined);
      setManualPath('');
      setManualName('');
      setShowManualWs(false);
    } catch {
      // Error surfaced via store.error banner
    }
  };

  const handleSwitchSpecialistAccount = async (sp: Specialist, newAccountId: string) => {
    if (!newAccountId || newAccountId === sp.accountId) return;
    setBusyId(sp.id);
    try {
      await switchSpecialistAccount(
        sp.id,
        newAccountId,
        `Relevo 1-click en @${sp.slug}`
      );
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSpecialist = async (sp: Specialist) => {
    if (sp.isPrimary) return;
    setBusyId(sp.id);
    try {
      await deleteSpecialist(sp.id);
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickModelChange = async (agent: AgentProfile, model: string) => {
    if (!model || model === agent.model) return;
    setBusyId(agent.id);
    try {
      await updateAgent(agent.id, { model });
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setBusyId(null);
    }
  };

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950 lg:w-80">
      {/* Brand Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xs font-bold tracking-widest text-zinc-100">LEGION</h1>
            <p className="text-[10px] text-zinc-500">Mission Control</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5" title="CLIs locales detectados">
          {clis.map((cli) => (
            <span
              key={cli.provider}
              title={`${PROVIDER_LABEL[cli.provider]}: ${
                cli.installed ? `instalado (${cli.version ?? 'ok'})` : 'no detectado'
              }`}
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                cli.installed
                  ? 'border-zinc-700/80 bg-zinc-900 text-zinc-300'
                  : 'border-zinc-800/60 bg-zinc-950 text-zinc-600'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  cli.installed ? 'bg-emerald-400' : 'bg-zinc-600'
                }`}
              />
              {cli.provider === 'antigravity' ? 'agy' : cli.provider}
            </span>
          ))}
        </div>
      </div>

      {/* Scrollable Sidebar Body */}
      <div className="flex min-h-0 flex-1 flex-col divide-y divide-zinc-800/70 overflow-y-auto">
        {/* 1. Workspaces */}
        <section className="p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Workspaces
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowManualWs((v) => !v)}
                title="Ingresar ruta manualmente"
                className="rounded px-1.5 py-1 text-[10px] text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
              >
                <Terminal className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => void handleAddWorkspaceClick()}
                disabled={loading}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
              >
                <FolderPlus className="h-3 w-3 text-indigo-400" />
                <span>+ Agregar workspace</span>
              </button>
            </div>
          </div>

          {showManualWs && (
            <form
              onSubmit={(e) => void handleManualSubmit(e)}
              className="mb-2.5 space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2"
            >
              <input
                type="text"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                placeholder="Ruta local (ej. C:\proyectos\mi-app)"
                className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Nombre visible (opcional)"
                className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowManualWs(false)}
                  className="rounded px-2 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!manualPath.trim() || loading}
                  className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  Agregar
                </button>
              </div>
            </form>
          )}

          {workspaces.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-900/30 p-3 text-center text-xs text-zinc-500">
              Agrega una carpeta Git o de investigación para comenzar.
            </div>
          ) : (
            <div className="space-y-1.5">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => void selectWorkspace(ws.id)}
                    className={`w-full rounded-lg border px-2.5 py-2 text-left transition ${
                      isActive
                        ? 'border-indigo-500/50 bg-zinc-900 shadow-sm'
                        : 'border-zinc-800/80 bg-zinc-900/30 hover:border-zinc-700 hover:bg-zinc-900/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {ws.name}
                      </span>
                      {ws.mode === 'git' ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          <GitBranch className="h-2.5 w-2.5" />
                          Git
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          <FolderSearch className="h-2.5 w-2.5" />
                          Investigación
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate font-mono text-[10px] text-zinc-500">
                      {ws.path}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Mi Legión (Especialistas) */}
        <section className="p-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                Mi Legión ({specialists.length})
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenSpecialistModal(null)}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/25"
            >
              <Plus className="h-3 w-3" />
              <span>+ Nuevo especialista</span>
            </button>
          </div>

          <div className="space-y-2">
            {orderedSpecialists.map((sp) => {
              const isBusy = busyId === sp.id;
              return (
                <div
                  key={sp.id}
                  className={`rounded-lg border p-2.5 transition ${
                    sp.isPrimary
                      ? 'border-indigo-500/50 bg-indigo-950/25'
                      : !sp.enabled
                        ? 'border-zinc-800/60 bg-zinc-950/40 opacity-60'
                        : 'border-zinc-800/80 bg-zinc-900/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {sp.isPrimary && (
                          <Crown className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                        )}
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          {sp.name}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-indigo-300">
                        @{sp.slug}
                      </span>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                          sp.permissionMode === 'acceptEdits'
                            ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                            : 'border-zinc-700 bg-zinc-800 text-zinc-300'
                        }`}
                      >
                        {sp.permissionMode === 'acceptEdits' ? 'edit' : 'plan'}
                      </span>

                      {sp.useWorktree && (
                        <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                          worktree
                        </span>
                      )}
                    </div>
                  </div>

                  {sp.description && (
                    <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-zinc-400">
                      {sp.description}
                    </p>
                  )}

                  <div className="mt-2 flex items-center gap-1.5">
                    <select
                      aria-label={`Cuenta LLM para @${sp.slug}`}
                      value={sp.accountId}
                      disabled={isBusy}
                      onChange={(e) =>
                        void handleSwitchSpecialistAccount(sp, e.target.value)
                      }
                      className="min-w-0 flex-1 rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-1 text-[10px] text-zinc-200 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({formatAgentProvider(a)})
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => onOpenSpecialistModal(sp)}
                      title={`Editar @${sp.slug}`}
                      className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-300 transition hover:bg-zinc-800"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>

                    {!sp.isPrimary && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteSpecialist(sp)}
                        title={`Eliminar @${sp.slug}`}
                        className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3. Cuentas LLM (Pool) */}
        <section className="p-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Cuentas LLM (Pool)
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void refreshCliModels()}
                title="Actualizar modelos desde CLIs instalados (agy models)"
                className="rounded border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={onOpenAddAgent}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
              >
                <UserPlus className="h-3 w-3 text-emerald-400" />
                <span>+ Agregar cuenta</span>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {agents.map((agent) => {
              const assignedCount = specialistCountByAccount.get(agent.id) ?? 0;
              const baseOptions =
                agent.provider === 'opencode' && agent.baseUrl
                  ? (MODEL_SUGGESTIONS.opencode ?? [])
                  : (cliModels[agent.provider]?.length
                      ? cliModels[agent.provider]
                      : (MODEL_SUGGESTIONS[agent.provider] ?? []));
              const modelOptions = baseOptions.some((o) => o.id === agent.model)
                ? baseOptions
                : [{ id: agent.model, label: agent.model }, ...baseOptions];
              const isBusy = busyId === agent.id;

              return (
                <div
                  key={agent.id}
                  className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        title={STATUS_LABEL[agent.status]}
                        className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT_CLASS[agent.status]}`}
                      />
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {agent.name}
                      </span>
                    </div>

                    <span className="shrink-0 rounded-full border border-zinc-700/80 bg-zinc-800/80 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                      {assignedCount} {assignedCount === 1 ? 'agente' : 'agentes'}
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                    <span className="font-mono text-zinc-300">
                      {formatAgentProvider(agent)}
                    </span>
                    <span className="text-zinc-500">{STATUS_LABEL[agent.status]}</span>
                  </div>

                  <div className="mt-1.5">
                    <select
                      aria-label={`Modelo de ${agent.name}`}
                      value={agent.model}
                      disabled={isBusy}
                      onChange={(e) => void handleQuickModelChange(agent, e.target.value)}
                      className="w-full rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-1 font-mono text-[10px] text-zinc-200 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                    >
                      {modelOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          Modelo: {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {agent.configDir && (
                    <p
                      title={agent.configDir}
                      className="mt-1 truncate font-mono text-[10px] text-zinc-500"
                    >
                      Perfil: {agent.configDir}
                    </p>
                  )}

                  {agent.baseUrl && (
                    <p
                      title={agent.baseUrl}
                      className="mt-1 truncate font-mono text-[10px] text-zinc-500"
                    >
                      Endpoint: {agent.baseUrl}
                    </p>
                  )}

                  {agent.lastError &&
                    (agent.status === 'error' || agent.status === 'rate_limited') && (
                      <p className="mt-1.5 rounded border border-orange-500/30 bg-orange-950/30 px-2 py-1 text-[10px] text-orange-200 line-clamp-2">
                        {agent.lastError}
                      </p>
                    )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
}
