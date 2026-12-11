import { useEffect, useMemo, useState } from 'react';
import {
  type AgentProfile,
  type AgentProvider,
  type AgentStatus,
  type EndpointPreset,
} from '@legion/shared';
import {
  FolderPlus,
  Folder,
  GitBranch,
  Loader2,
  Pencil,
  RefreshCw,
  Shield,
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
  /** Abre el modal de la cuenta Gratis (FreeLLMAPI), que no se edita con el modal de cuentas. */
  onOpenFreeModels?: () => void;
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
  codex: 'Codex',
  qwen: 'Qwen Code',
  mock: 'Mock',
};

const ENDPOINT_PRESET_LABEL: Record<EndpointPreset, string> = {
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

export function Sidebar({ onOpenAddAgent, onOpenEditAgent, onOpenFreeModels }: SidebarProps) {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const allAgents = useLegionStore((s) => s.agents);
  const busy = useLegionStore((s) => s.busy);
  const clis = useLegionStore((s) => s.clis);
  const refreshCliModels = useLegionStore((s) => s.refreshCliModels);
  const loading = useLegionStore((s) => s.loading);
  const selectWorkspace = useLegionStore((s) => s.selectWorkspace);
  const addWorkspace = useLegionStore((s) => s.addWorkspace);
  const deleteAgent = useLegionStore((s) => s.deleteAgent);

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

  /** Proyectos con alguna sesión trabajando. */
  const busyWorkspaces = useMemo(() => new Set(Object.values(busy)), [busy]);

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
      <div className="flex shrink-0 flex-col gap-2 border-b border-zinc-800/80 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xs font-bold tracking-widest text-zinc-100">LEGION</h1>
            <p className="text-[10px] text-zinc-500">Mission Control</p>
          </div>
        </div>

        {/* CLIs detectados: bajan de línea si no entran (pueden ser varios). */}
        <div className="flex flex-wrap items-center gap-1.5" title="CLIs locales detectados">
          {/* opencode ya no lo usa Legion; Qwen Code viene incluido y corre las cuentas de API. */}
          {clis.filter((cli) => cli.provider !== 'opencode' && (SHOW_LOCAL_ROUTERS || cli.provider !== 'qwen')).map((cli) => (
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
              Proyectos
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
                <span>+ Agregar proyecto</span>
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
              Agregá una carpeta para comenzar.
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
                      <span className="flex min-w-0 items-center gap-1.5">
                        {busyWorkspaces.has(ws.id) && (
                          <Loader2
                            aria-label="Trabajando"
                            className="h-3 w-3 shrink-0 animate-spin text-indigo-300"
                          />
                        )}
                        <span className="truncate text-xs font-semibold text-zinc-100">{ws.name}</span>
                      </span>
                      {ws.mode === 'git' ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          <GitBranch className="h-2.5 w-2.5" />
                          Git
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          <Folder className="h-2.5 w-2.5" />
                          Carpeta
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
                Ninguna. Claude Code carga las skills de la carpeta .claude/skills del proyecto.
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

        {/* Cuentas conectadas */}
        <section className="p-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Cuentas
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
              const isBusy = busyId === agent.id;
              // La cuenta de FreeLLMAPI viene con Legion: no se borra ni se renombra, se configura en Modelos gratis.
              const builtIn = agent.endpointPreset === 'freellmapi';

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
                      {/* Renombrar / eliminar la cuenta (el login se gestiona en la consola del CLI) */}
                      {builtIn ? (
                        <>
                          <span
                            title="Viene con Legion: no se puede borrar ni renombrar"
                            className="rounded-full border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-300"
                          >
                            Integrada
                          </span>
                          {onOpenFreeModels && (
                            <button
                              type="button"
                              onClick={onOpenFreeModels}
                              title="Configurar la cuenta Gratis"
                              aria-label="Configurar la cuenta Gratis"
                              className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-300 transition hover:bg-zinc-800"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          )}
                        </>
                      ) : (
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
                            disabled={isBusy}
                            onClick={() => void handleDeleteAgent(agent)}
                            title={`Eliminar ${agent.name}`}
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

                  {builtIn ? (
                    <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-500">
                      Junta las capas gratis de tus cuentas de agregador. No hay que configurarla: sumá cuentas con
                      clave (OpenRouter, Groq…) y usala con el modelo <code className="text-zinc-400">auto</code>.
                    </p>
                  ) : (
                    <AccountInfoBlock agent={agent} />
                  )}

                  {agent.configDir && (
                    <p
                      title={agent.configDir}
                      className="mt-1 truncate font-mono text-[10px] text-zinc-500"
                    >
                      Perfil: {agent.configDir}
                    </p>
                  )}

                  {agent.baseUrl && !builtIn && (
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
