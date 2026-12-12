import { useEffect, useState } from 'react';
import type { AgentProfile } from '@legion/shared';
import { AlertTriangle, X } from 'lucide-react';
import { AddAgentModal } from './components/AddAgentModal';
import { SessionChat } from './components/SessionChat';
import { Sidebar } from './components/Sidebar';
import { SettingsView } from './components/settings/SettingsView';
import { SHOW_LOCAL_ROUTERS } from './lib/features';
import { useLegionStore } from './store/useLegionStore';

export function App() {
  const init = useLegionStore((s) => s.init);
  const error = useLegionStore((s) => s.error);
  const clearError = useLegionStore((s) => s.clearError);

  const [isAddAgentOpen, setIsAddAgentOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AgentProfile | null>(null);
  const view = useLegionStore((s) => s.view);
  const openSettings = useLegionStore((s) => s.openSettings);
  const openFreeModels = SHOW_LOCAL_ROUTERS ? () => openSettings('freellmapi') : undefined;

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100 antialiased selection:bg-indigo-500/30">
      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-950/60 px-4 py-2 text-xs text-rose-200"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span className="truncate font-medium">{error}</span>
          </div>
          <button
            type="button"
            onClick={clearError}
            aria-label="Cerrar error"
            className="rounded p-1 text-rose-300 transition hover:bg-rose-900/60 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* La pantalla de trabajo queda montada (oculta) para no perder el borrador del chat ni su scroll. */}
      <div className={`min-h-0 flex-1 overflow-hidden ${view === 'settings' ? 'hidden' : 'flex'}`}>
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col bg-zinc-950">
          <SessionChat onOpenFreeModels={openFreeModels} />
        </main>
      </div>
      {view === 'settings' && (
        <SettingsView
          onOpenAddAgent={() => {
            setEditingAgent(null);
            setIsAddAgentOpen(true);
          }}
          onOpenEditAgent={(a) => {
            setEditingAgent(a);
            setIsAddAgentOpen(true);
          }}
        />
      )}

      <AddAgentModal
        isOpen={isAddAgentOpen}
        agent={editingAgent}
        onClose={() => {
          setIsAddAgentOpen(false);
          setEditingAgent(null);
        }}
      />
    </div>
  );
}

export default App;
