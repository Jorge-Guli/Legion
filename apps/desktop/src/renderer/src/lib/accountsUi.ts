import type { AgentStatus } from '@legion/shared';

export { PROVIDER_LABEL, accountKind } from '@legion/shared';

export const STATUS_DOT_CLASS: Record<AgentStatus, string> = {
  ready: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]',
  working: 'bg-amber-400 animate-pulse shadow-[0_0_6px_rgba(251,191,36,0.7)]',
  rate_limited: 'bg-orange-500',
  error: 'bg-rose-500',
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  ready: 'Listo',
  working: 'Trabajando',
  rate_limited: 'Límite alcanzado',
  error: 'Error',
};
