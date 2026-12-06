import { useEffect, useState } from 'react';
import type { AgentProfile, Specialist } from '@legion/shared';
import { AlertTriangle, GitCompare, Layers, MessageSquare, Users, X, Zap } from 'lucide-react';
import { SHOW_LOCAL_ROUTERS } from './lib/features';
import { AddAgentModal } from './components/AddAgentModal';
import { ArchitectChat } from './components/ArchitectChat';
import { DiffsPanel } from './components/DiffsPanel';
import { FreePoolPanel } from './components/FreePoolPanel';
import { Sidebar } from './components/Sidebar';
import { SpecialistModal } from './components/SpecialistModal';
import { SwarmBoard } from './components/SwarmBoard';
import { SHOW_SWARM_BOARD } from './lib/features';
import { TeamFeed } from './components/TeamFeed';
import { useLegionStore } from './store/useLegionStore';

type CenterView = 'chat' | 'swarm';
type RightTab = 'team' | 'diffs' | 'pool';

export function App() {
  const init = useLegionStore((s) => s.init);
  const error = useLegionStore((s) => s.error);
  const clearError = useLegionStore((s) => s.clearError);
  const tasks = useLegionStore((s) => s.tasks);
  const diffs = useLegionStore((s) => s.diffs);
  const swarmMembers = useLegionStore((s) => s.swarmMembers);
  const routerStatus = useLegionStore((s) => s.routerStatus);

  const [centerView, setCenterView] = useState<CenterView>('chat');
  const [rightTab, setRightTab] = useState<RightTab>('team');
  const [isAddAgentOpen, setIsAddAgentOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AgentProfile | null>(null);
  const [specialistModal, setSpecialistModal] = useState<{
    open: boolean;
    specialist: Specialist | null;
  }>({ open: false, specialist: null });

  useEffect(() => {
    void init();
  }, [init]);

  const activeTasksCount = tasks.filter((t) => t.status !== 'done').length;
  const changedDiffsCount = diffs.filter((d) => d.hasChanges).length;
  const activeSwarmMembersCount = swarmMembers.filter((m) => m.state !== 'killed').length;
  const healthyProvidersCount = routerStatus
    ? Math.max(0, routerStatus.activeCount - routerStatus.coolingDownCount)
    : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100 antialiased selection:bg-indigo-500/30">
      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-950/60 px-4 py-2 text-xs text-rose-200"
        >
          <div className="flex items-center gap-2 min-w-0">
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

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          onOpenAddAgent={() => {
            setEditingAgent(null);
            setIsAddAgentOpen(true);
          }}
          onOpenEditAgent={(a) => {
            setEditingAgent(a);
            setIsAddAgentOpen(true);
          }}
          onOpenSpecialistModal={(sp) =>
            setSpecialistModal({ open: true, specialist: sp ?? null })
          }
        />

        <main className="flex min-w-0 flex-1 flex-col bg-zinc-950">
          <div className="flex shrink-0 items-center justify-between border-b border-zinc-800/80 bg-zinc-950/90 px-4 py-1.5">
            <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 p-0.5">
              <button
                type="button"
                onClick={() => setCenterView('chat')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                  centerView === 'chat'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>Chat</span>
              </button>
              {SHOW_SWARM_BOARD && (
              <button
                type="button"
                onClick={() => setCenterView('swarm')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                  centerView === 'swarm'
                    ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-500/40'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                <span>Swarm Board</span>
                {activeSwarmMembersCount > 0 && (
                  <span className="rounded-full bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                    {activeSwarmMembersCount}
                  </span>
                )}
              </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            {centerView === 'chat' ? (
              <ArchitectChat
                onCreateAgent={() => setSpecialistModal({ open: true, specialist: null })}
                onEditPrimarySpecialist={(sp) =>
                  setSpecialistModal({ open: true, specialist: sp })
                }
              />
            ) : (
              <SwarmBoard />
            )}
          </div>
        </main>

        <aside className="flex w-80 shrink-0 flex-col border-l border-zinc-800/80 bg-zinc-900/40 xl:w-[420px]">
          <div className="flex shrink-0 items-center gap-1 border-b border-zinc-800/80 bg-zinc-950/60 p-1.5">
            <button
              type="button"
              onClick={() => setRightTab('team')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                rightTab === 'team'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Equipo</span>
              {activeTasksCount > 0 && (
                <span className="rounded-full bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                  {activeTasksCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setRightTab('diffs')}
              className={`flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition ${
                rightTab === 'diffs'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Diffs</span>
              {changedDiffsCount > 0 && (
                <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                  {changedDiffsCount}
                </span>
              )}
            </button>

            {SHOW_LOCAL_ROUTERS && (
            <button
              type="button"
              onClick={() => setRightTab('pool')}
              className={`flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition ${
                rightTab === 'pool'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
              }`}
            >
              <Zap className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate">Free Pool</span>
              {healthyProvidersCount > 0 && (
                <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                  {healthyProvidersCount}
                </span>
              )}
            </button>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            {rightTab === 'team' ? (
              <TeamFeed />
            ) : rightTab === 'diffs' ? (
              <DiffsPanel />
            ) : SHOW_LOCAL_ROUTERS ? (
              <FreePoolPanel />
            ) : null}
          </div>
        </aside>
      </div>

      <AddAgentModal
        isOpen={isAddAgentOpen}
        agent={editingAgent}
        onClose={() => {
          setIsAddAgentOpen(false);
          setEditingAgent(null);
        }}
      />

      <SpecialistModal
        isOpen={specialistModal.open}
        specialist={specialistModal.specialist}
        onClose={() => setSpecialistModal({ open: false, specialist: null })}
      />
    </div>
  );
}

export default App;
