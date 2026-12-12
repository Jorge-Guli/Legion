import { useMemo, useState } from 'react';
import { FolderPlus, Folder, GitBranch, Loader2, Settings, Shield, Terminal } from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';

/** Panel izquierdo de la pantalla de trabajo: proyectos. Cuentas, FreeLLMAPI y skills están en Configuración. */
export function Sidebar() {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const busy = useLegionStore((s) => s.busy);
  const loading = useLegionStore((s) => s.loading);
  const selectWorkspace = useLegionStore((s) => s.selectWorkspace);
  const addWorkspace = useLegionStore((s) => s.addWorkspace);
  const openSettings = useLegionStore((s) => s.openSettings);

  const [showManualWs, setShowManualWs] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [manualName, setManualName] = useState('');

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
      </div>
    </aside>
  );
}
