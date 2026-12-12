import type { AgentProfile } from '@legion/shared';

/** Configuración → Cuentas (la tabla llega en la tarea siguiente). */
export function AccountsPanel(_props: { onOpenAddAgent: () => void; onOpenEditAgent: (agent: AgentProfile) => void }) {
  return <p className="text-xs text-zinc-500">Cuentas</p>;
}
