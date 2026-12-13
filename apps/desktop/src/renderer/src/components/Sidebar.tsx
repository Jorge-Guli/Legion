import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GitBranch,
  Loader2,
  MessageSquarePlus,
  Plus,
  Settings,
  Shield,
  Terminal,
} from 'lucide-react';
import { CHATS_WORKSPACE_ID, countPendingApprovals, isChatsWorkspace, type ChatSession } from '@legion/shared';
import { selectActiveSession, useLegionStore } from '../store/useLegionStore';
import { SessionRow } from './sidebar/SessionRow';

/**
 * Panel izquierdo de la pantalla de trabajo: Chats (sesiones sin proyecto) y proyectos con sus sesiones.
 * Cuentas, FreeLLMAPI y skills están en Configuración.
 */
export function Sidebar() {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const busy = useLegionStore((s) => s.busy);
  const loading = useLegionStore((s) => s.loading);
  const selectWorkspace = useLegionStore((s) => s.selectWorkspace);
  const addWorkspace = useLegionStore((s) => s.addWorkspace);
  const openSettings = useLegionStore((s) => s.openSettings);
  const sessions = useLegionStore((s) => s.sessions);
  const activeSession = useLegionStore(selectActiveSession);
  const messages = useLegionStore((s) => s.messages);
  const expanded = useLegionStore((s) => s.expandedWorkspaces);
  const toggleExpanded = useLegionStore((s) => s.toggleWorkspaceExpanded);
  const selectSession = useLegionStore((s) => s.selectSession);
  const createSession = useLegionStore((s) => s.createSession);
  const updateSession = useLegionStore((s) => s.updateSession);
  const moveSession = useLegionStore((s) => s.moveSession);
  const deleteSession = useLegionStore((s) => s.deleteSession);

  const [showManualWs, setShowManualWs] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [manualName, setManualName] = useState('');

  /** Proyectos con alguna sesión trabajando. */
  const busyWorkspaces = useMemo(() => new Set(Object.values(busy)), [busy]);
  /** Sesiones por proyecto, la más reciente primero. */
  const sessionsByWorkspace = useMemo(() => {
    const map = new Map<string, ChatSession[]>();
    for (const s of [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      const list = map.get(s.workspaceId) ?? [];
      list.push(s);
      map.set(s.workspaceId, list);
    }
    return map;
  }, [sessions]);
  const pendingInActive = useMemo(() => countPendingApprovals(messages) > 0, [messages]);
  const projects = useMemo(() => workspaces.filter((w) => !isChatsWorkspace(w)), [workspaces]);

  const renderSessions = (list: ChatSession[]) => {
    const ids = new Set(list.map((s) => s.id));
    const childrenOf = new Map<string, ChatSession[]>();
    const top: ChatSession[] = [];
    for (const s of list) {
      if (s.parentSessionId && ids.has(s.parentSessionId)) {
        const kids = childrenOf.get(s.parentSessionId) ?? [];
        kids.push(s);
        childrenOf.set(s.parentSessionId, kids);
      } else {
        top.push(s);
      }
    }
    // Destinos para "Mover a…": los otros proyectos y, al final, Chats (sin proyecto).
    const moveTargetsFor = (s: ChatSession) => [
      ...projects.filter((w) => w.id !== s.workspaceId).map((w) => ({ id: w.id, name: w.name })),
      ...(s.workspaceId === CHATS_WORKSPACE_ID ? [] : [{ id: CHATS_WORKSPACE_ID, name: 'Chats (sin proyecto)' }]),
    ];
    const row = (s: ChatSession, child: boolean) => (
      <SessionRow
        key={s.id}
        session={s}
        child={child}
        active={s.id === activeSession?.id}
        busy={Boolean(busy[s.id])}
        pending={s.id === activeSession?.id && pendingInActive}
        onSelect={() => void selectSession(s.id)}
        onRename={(title) => void updateSession(s.id, { title })}
        moveTargets={child ? undefined : moveTargetsFor(s)}
        onMove={(workspaceId) => void moveSession(s.id, workspaceId)}
        onDelete={() => void deleteSession(s.id)}
      />
    );
    return top.flatMap((s) => [row(s, false), ...(childrenOf.get(s.id) ?? []).map((c) => row(c, true))]);
  };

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
          <button
            type="button"
            onClick={() => openSettings('accounts')}
            title="Configuración: cuentas, FreeLLMAPI y skills"
            aria-label="Configuración"
            className="ml-auto rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-100"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => void createSession(CHATS_WORKSPACE_ID)}
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-zinc-700/80 bg-zinc-900 px-2 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
        >
          <MessageSquarePlus className="h-3.5 w-3.5 text-indigo-400" /> Nueva sesión
        </button>
      </div>

      {/* Scrollable Sidebar Body */}
      <div className="flex min-h-0 flex-1 flex-col divide-y divide-zinc-800/70 overflow-y-auto">
        {/* Chats: sesiones sin proyecto */}
        <section className="p-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Chats</div>
          {(sessionsByWorkspace.get(CHATS_WORKSPACE_ID) ?? []).length === 0 ? (
            <p className="px-2 text-[11px] text-zinc-500">Sin chats todavía.</p>
          ) : (
            <div className="space-y-0.5">{renderSessions(sessionsByWorkspace.get(CHATS_WORKSPACE_ID) ?? [])}</div>
          )}
        </section>

        {/* Proyectos con sus sesiones */}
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

          {projects.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-900/30 p-3 text-center text-xs text-zinc-500">
              Agregá una carpeta para trabajar en un proyecto.
            </div>
          ) : (
            <div className="space-y-1">
              {projects.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                const open = Boolean(expanded[ws.id]);
                const list = sessionsByWorkspace.get(ws.id) ?? [];
                return (
                  <div key={ws.id}>
                    <div
                      className={`group flex items-center gap-1 rounded-md px-1 py-1 transition ${
                        isActive ? 'bg-zinc-900' : 'hover:bg-zinc-900/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleExpanded(ws.id)}
                        aria-label={open ? 'Plegar' : 'Desplegar'}
                        className="rounded p-0.5 text-zinc-500 hover:text-zinc-200"
                      >
                        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void selectWorkspace(ws.id)}
                        title={ws.path}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span className="truncate text-xs font-semibold text-zinc-100">{ws.name}</span>
                        {!open && busyWorkspaces.has(ws.id) && (
                          <Loader2 aria-label="Trabajando" className="h-3 w-3 shrink-0 animate-spin text-indigo-300" />
                        )}
                      </button>
                      {ws.mode === 'git' && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          <GitBranch className="h-2.5 w-2.5" />
                          Git
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void createSession(ws.id)}
                        title="Nueva sesión en este proyecto"
                        aria-label="Nueva sesión en este proyecto"
                        className="rounded p-0.5 text-zinc-500 hover:text-zinc-200"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {open && (
                      <div className="ml-4 mt-0.5 space-y-0.5 border-l border-zinc-800/80 pl-1.5">
                        {list.length === 0 ? (
                          <p className="px-2 py-1 text-[11px] text-zinc-500">Sin sesiones.</p>
                        ) : (
                          renderSessions(list)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
