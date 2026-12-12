import { useEffect } from 'react';
import { countPendingApprovals, type AgentProfile } from '@legion/shared';
import { ArrowLeft, BellRing, Loader2, Puzzle, Sparkles, Users } from 'lucide-react';
import { useLegionStore, type SettingsSection } from '../../store/useLegionStore';
import { AccountsPanel } from './AccountsPanel';
import { FreeLlmApiPanel } from './FreeLlmApiPanel';
import { SkillsPanel } from './SkillsPanel';

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: typeof Users }> = [
  { id: 'accounts', label: 'Cuentas', icon: Users },
  { id: 'freellmapi', label: 'FreeLLMAPI', icon: Sparkles },
  { id: 'skills', label: 'Skills', icon: Puzzle },
];

/**
 * Pantalla de Configuración: ocupa toda la ventana en lugar de la de trabajo. Volver (o Esc) deja al usuario en el
 * mismo proyecto y la misma sesión; las sesiones siguen corriendo mientras tanto.
 */
export function SettingsView({
  onOpenAddAgent,
  onOpenEditAgent,
}: {
  onOpenAddAgent: () => void;
  onOpenEditAgent: (agent: AgentProfile) => void;
}) {
  const section = useLegionStore((s) => s.settingsSection);
  const openSettings = useLegionStore((s) => s.openSettings);
  const closeSettings = useLegionStore((s) => s.closeSettings);
  const working = useLegionStore((s) => Object.keys(s.busy).length);
  // La sesión abierta espera un permiso, un plan o una respuesta: sin esto, el turno queda frenado sin que se note.
  const pending = useLegionStore((s) => countPendingApprovals(s.messages));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Un modal abierto marca el evento antes (fase de captura): ese Esc es suyo.
      if (e.key === 'Escape' && !e.defaultPrevented) closeSettings();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeSettings]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-zinc-800/80 px-4 py-2.5">
        <button
          type="button"
          onClick={closeSettings}
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700/80 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 transition hover:bg-zinc-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver
        </button>
        <h1 className="text-sm font-semibold text-zinc-100">Configuración</h1>
        {pending > 0 && (
          <button
            type="button"
            onClick={closeSettings}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-200 transition hover:bg-amber-500/20"
          >
            <BellRing className="h-3 w-3" />
            La sesión espera tu respuesta
          </button>
        )}
        {working > 0 && (
          <span className={`${pending > 0 ? '' : 'ml-auto '}inline-flex items-center gap-1.5 text-[11px] text-indigo-300`}>
            <Loader2 className="h-3 w-3 animate-spin" />
            {working === 1 ? '1 sesión trabajando' : `${working} sesiones trabajando`}
          </span>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="w-48 shrink-0 space-y-0.5 border-r border-zinc-800/80 p-2">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => openSettings(id)}
              aria-current={section === id ? 'page' : undefined}
              className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                section === id ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto p-5">
          {section === 'accounts' && <AccountsPanel onOpenAddAgent={onOpenAddAgent} onOpenEditAgent={onOpenEditAgent} />}
          {section === 'freellmapi' && <FreeLlmApiPanel />}
          {section === 'skills' && <SkillsPanel />}
        </main>
      </div>
    </div>
  );
}
