import { useEffect, useMemo, useState } from 'react';
import {
  type AgentProfile,
  type AgentProvider,
  type AgentStatus,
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
import { api } from '../lib/api';
import { useLegionStore } from '../store/useLegionStore';
import { AccountInfoBlock } from './AccountInfoBlock';
import { SHOW_LOCAL_ROUTERS, isVisibleAgent } from '../lib/features';

interface SidebarProps {
  onOpenAddAgent: () => void;
  onOpenEditAgent: (agent: AgentProfile) => void;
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

function formatAgentProvider(agent: AgentProfile): string {
  if (agent.endpointPreset) return ENDPOINT_PRESET_LABEL[agent.endpointPreset];
  if (agent.baseUrl) return 'API /v1';
  return PROVIDER_LABEL[agent.provider];
}

export function Sidebar({ onOpenAddAgent, onOpenEditAgent, onOpenSpecialistModal }: SidebarProps) {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const allAgents = useLegionStore((s) => s.agents);
  const specialists = useLegionStore((s) => s.specialists);
  const clis = useLegionStore((s) => s.clis);
  const refreshCliModels = useLegionStore((s) => s.refreshCliModels);
  const loading = useLegionStore((s) => s.loading);
  const selectWorkspace = useLegionStore((s) => s.selectWorkspace);
  const addWorkspace = useLegionStore((s) => s.addWorkspace);
  const deleteAgent = useLegionStore((s) => s.deleteAgent);
  const switchSpecialistAccount = useLegionStore((s) => s.switchSpecialistAccount);
  const deleteSpecialist = useLegionStore((s) => s.deleteSpecialist);

  const agents = useMemo(() => allAgents.filter(isVisibleAgent), [allAgents]);

  const [showManualWs, setShowManualWs] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [manualName, setManualName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [skills, setSkills] = useState<{
    project: Array<{ name: string; description: string }>;
    available: Array<{ name: string; description: string }>;
  }>({ project: [], available: [] });

  const reloadSkills = async (workspaceId: string | null) => {
    if (!workspaceId) {
      setSkills({ project: [], available: [] });
      return;
    }
    try {
      setSkills(await api.getSkills(workspaceId));
    } catch {
      setSkills({ project: [], available: [] });
    }
  };

  useEffect(() => {
    void reloadSkills(activeWorkspaceId);
  }, [activeWorkspaceId]);

  const handleInstallSkill = async (name: string) => {
    if (!activeWorkspaceId || !name) return;
    try {
      await api.installSkill(activeWorkspaceId, name);
    } finally {
      await reloadSkills(activeWorkspaceId);
    }
  };

  const orderedSpecialists = useMemo(
    () =>
      specialists
        .filter((sp) => sp.workspaceId === null || sp.workspaceId === activeWorkspaceId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [specialists, activeWorkspaceId]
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

  const handleDeleteAgent = async (agent: AgentProfile) => {
    if (!window.confirm(`¿Eliminar la cuenta "${agent.name}"?`)) return;
    setBusyId(agent.id);
    try {
      await deleteAgent(agent.id);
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
          {clis.filter((cli) => SHOW_LOCAL_ROUTERS || cli.provider !== 'opencode').map((cli) => (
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
                Agentes ({orderedSpecialists.length})
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenSpecialistModal()}
              className="rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200 transition hover:bg-zinc-800"
            >
              + Agente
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
                      {allAgents
                        .filter((a) => isVisibleAgent(a) || a.id === sp.accountId)
                        .map((a) => (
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

        {/* Skills del proyecto */}
        {activeWorkspaceId && (
          <section className="border-t border-zinc-800/60 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                Skills del proyecto ({skills.project.length})
              </span>
            </div>
            {skills.project.length === 0 ? (
              <p className="text-[10px] text-zinc-500">
                Ninguna. Los agentes de Claude cargan las skills de la carpeta .claude/skills del proyecto.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1">
                {skills.project.map((sk) => (
                  <span
                    key={sk.name}
                    title={sk.description}
                    className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                  >
                    {sk.name}
                  </span>
                ))}
              </div>
            )}
            {skills.available.length > 0 && (
              <select
                aria-label="Agregar skill al proyecto"
                value=""
                onChange={(e) => void handleInstallSkill(e.target.value)}
                className="mt-2 w-full rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-1 text-[10px] text-zinc-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">+ Agregar skill instalada…</option>
                {skills.available.map((sk) => (
                  <option key={sk.name} value={sk.name}>
                    {sk.name}
                  </option>
                ))}
              </select>
            )}
          </section>
        )}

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
                title="Actualizar modelos disponibles de los CLIs"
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

                    <div className="flex shrink-0 items-center gap-1">
                      <span className="rounded-full border border-zinc-700/80 bg-zinc-800/80 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                        {assignedCount} {assignedCount === 1 ? 'agente' : 'agentes'}
                      </span>
                      {/* Renombrar / eliminar la cuenta (el login se gestiona en la consola del CLI) */}
                      {(
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onOpenEditAgent(agent)}
                            title={`Editar ${agent.name}`}
                            className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || assignedCount > 0}
                            onClick={() => void handleDeleteAgent(agent)}
                            title={
                              assignedCount > 0
                                ? 'Reasigná sus especialistas antes de eliminarla'
                                : `Eliminar ${agent.name}`
                            }
                            className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                    <span className="font-mono text-zinc-300">
                      {formatAgentProvider(agent)}
                    </span>
                    <span className="text-zinc-500">{STATUS_LABEL[agent.status]}</span>
                  </div>

                  <AccountInfoBlock agent={agent} />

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
