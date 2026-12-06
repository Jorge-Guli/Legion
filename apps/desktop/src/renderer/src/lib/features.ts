import type { AgentProfile } from '@legion/shared';

/**
 * Foco actual: cuentas pagas vía CLI oficial (Claude Code / Antigravity).
 * Routers, Free Pool y modelos locales (/v1: Ollama, OpenRouter, etc.) quedan ocultos
 * hasta retomarlos. Poner en `true` para volver a mostrarlos (el backend sigue intacto).
 */
export const SHOW_LOCAL_ROUTERS = false;

/** Swarm Board (automatización multi-agente): archivado por ahora; el backend sigue intacto. */
export const SHOW_SWARM_BOARD = false;

/** ¿Debe mostrarse/seleccionarse esta cuenta en la UI? */
export function isVisibleAgent(agent: AgentProfile): boolean {
  if (SHOW_LOCAL_ROUTERS) return true;
  return agent.provider === 'claude' || agent.provider === 'antigravity';
}
