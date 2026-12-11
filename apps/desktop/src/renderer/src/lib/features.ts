import type { AgentProfile } from '@legion/shared';

/**
 * Conexiones a agregadores y APIs (/v1: OpenRouter, Kilo, Groq, Ollama…) y el panel "Modelos gratis" (FreeLLMAPI).
 * Corren con Qwen Code (incluido en Legion). Poner en `false` para ocultarlos de la UI (el backend sigue igual).
 */
export const SHOW_LOCAL_ROUTERS = true;

/** ¿Debe mostrarse/seleccionarse esta cuenta en la UI? */
export function isVisibleAgent(agent: AgentProfile): boolean {
  if (agent.provider === 'mock') return false;
  if (SHOW_LOCAL_ROUTERS) return true;
  return agent.provider === 'claude' || agent.provider === 'antigravity' || agent.provider === 'codex';
}
