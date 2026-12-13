import type { AgentProfile } from '@legion/shared';
import { listCliModels } from '../adapters/discovery.js';
import type { AgentEndpointResolver } from './account-proxy.js';
import type { FreeLlmApiService } from './freellmapi-service.js';
import { listEndpointModels, type CatalogResult } from './model-catalog.js';

/**
 * Modelos que se pueden elegir en una sesión con esta cuenta, marcando los gratis y los que admiten herramientas.
 * La usan el selector del chat (`GET /api/agents/:id/models`) y el MCP de Legion (`legion_listar_cuentas`).
 */
export async function listAccountModels(
  agent: AgentProfile,
  deps: { resolveEndpoint: AgentEndpointResolver; freellmapi?: FreeLlmApiService; refresh?: boolean }
): Promise<CatalogResult> {
  const refresh = deps.refresh ?? false;
  if (agent.baseUrl) {
    const endpoint = deps.resolveEndpoint(agent.id);
    if (!endpoint) {
      const state = deps.freellmapi?.status();
      return { models: [], error: state?.error ?? 'FreeLLMAPI todavía está arrancando.' };
    }
    return listEndpointModels({
      baseUrl: endpoint.baseUrl,
      apiKey: endpoint.apiKey,
      preset: agent.endpointPreset,
      refresh,
    });
  }
  if (agent.provider === 'mock' || agent.provider === 'qwen') return { models: [] };
  return { models: (await listCliModels(agent.provider, { refresh })).models };
}
