import { ENDPOINT_PRESETS } from './presets.js';
import type { AgentProfile, AgentProvider, ApprovalRequest, EndpointPreset } from './types.js';

export const PROVIDER_LABEL: Record<AgentProvider, string> = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  opencode: 'OpenCode',
  codex: 'Codex',
  qwen: 'Qwen Code',
  mock: 'Mock',
};

/** Tipo de cuenta que se muestra: el servicio si tiene endpoint, el CLI si no. */
export function accountKind(a: Pick<AgentProfile, 'provider' | 'endpointPreset'>): string {
  if (a.endpointPreset) return ENDPOINT_PRESETS[a.endpointPreset].label;
  return PROVIDER_LABEL[a.provider];
}

/** Pedidos de permiso, planes o preguntas que esperan respuesta del usuario. */
export function countPendingApprovals(messages: Array<{ approval: Pick<ApprovalRequest, 'status'> | null }>): number {
  return messages.filter((m) => m.approval?.status === 'pending').length;
}

/**
 * Plataforma de FreeLLMAPI que corresponde a cada preset de Legion. Las cuentas con estos presets
 * le pasan su clave a FreeLLMAPI: así las capas gratis de todas suman en un solo `auto`.
 * Las que no están acá (deepseek, github_models, ollama_cloud) se usan solo directo.
 */
export const PLATFORM_BY_PRESET: Partial<Record<EndpointPreset, string>> = {
  openrouter: 'openrouter',
  groq: 'groq',
  cerebras: 'cerebras',
  google_ai_studio: 'google',
  nvidia_nim: 'nvidia',
  mistral: 'mistral',
  huggingface: 'huggingface',
  kilocode: 'kilo',
  opencode_zen: 'opencode',
};

/** Presets que entran como "endpoint propio" (customProviders): servidores /v1 sin plataforma conocida. */
export const CUSTOM_PRESETS: EndpointPreset[] = ['ollama', 'custom'];

/** La cuenta que usa el FreeLLMAPI integrado se reconoce por su preset. */
export function isFreeLlmApiAccount(agent: Pick<AgentProfile, 'endpointPreset'>): boolean {
  return agent.endpointPreset === 'freellmapi';
}

/** La cuenta le pasa su clave (o su endpoint) a la cuenta Gratis. Misma regla que arma la config de FreeLLMAPI. */
export function feedsFreeLlmApi(agent: Pick<AgentProfile, 'endpointPreset' | 'hasApiKey' | 'baseUrl'>): boolean {
  const preset = agent.endpointPreset;
  if (!preset || isFreeLlmApiAccount(agent)) return false;
  if (PLATFORM_BY_PRESET[preset]) return agent.hasApiKey;
  if (CUSTOM_PRESETS.includes(preset)) return Boolean(agent.baseUrl);
  return false;
}

export type AccountGroup = 'cli' | 'free' | 'api' | 'custom';

export const ACCOUNT_GROUP_LABEL: Record<AccountGroup, string> = {
  cli: 'CLI',
  free: 'Gratis',
  api: 'Agregadores y APIs',
  custom: 'Custom',
};

const GROUP_ORDER: AccountGroup[] = ['cli', 'free', 'api', 'custom'];

export function accountGroup(agent: Pick<AgentProfile, 'provider' | 'endpointPreset'>): AccountGroup {
  if (isFreeLlmApiAccount(agent)) return 'free';
  if (agent.endpointPreset === 'custom') return 'custom';
  if (agent.endpointPreset) return 'api';
  return 'cli';
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Busca por nombre, por el tipo que se ve (servicio o CLI), por el preset y por el grupo, sin distinguir mayúsculas
 * ni acentos. No usa el proveedor interno: todas las cuentas de API corren con Qwen y "qwen" las traería a todas.
 */
export function filterAccounts<T extends AgentProfile>(accounts: T[], query: string): T[] {
  const q = fold(query.trim());
  if (!q) return accounts;
  return accounts.filter((a) =>
    [a.name, accountKind(a), a.endpointPreset ?? '', ACCOUNT_GROUP_LABEL[accountGroup(a)]].some((field) => fold(field).includes(q))
  );
}

const byName = (a: AgentProfile, b: AgentProfile) => a.name.localeCompare(b.name, 'es');

const MAX_RECENT = 5;

/** Orden del selector de cuenta: favoritas, recientes (hasta 5) y el resto agrupado. Ninguna cuenta se repite. */
export function orderPickerAccounts(
  accounts: AgentProfile[],
  recentIds: string[]
): { favorites: AgentProfile[]; recent: AgentProfile[]; groups: Array<{ group: AccountGroup; accounts: AgentProfile[] }> } {
  const favorites = accounts.filter((a) => a.favorite).sort(byName);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const recent: AgentProfile[] = [];
  for (const id of recentIds) {
    if (recent.length >= MAX_RECENT) break;
    const a = byId.get(id);
    if (a && !a.favorite && !recent.includes(a)) recent.push(a);
  }
  const shown = new Set([...favorites, ...recent].map((a) => a.id));
  const groups = GROUP_ORDER.map((group) => ({
    group,
    accounts: accounts.filter((a) => !shown.has(a.id) && accountGroup(a) === group).sort(byName),
  })).filter((g) => g.accounts.length > 0);
  return { favorites, recent, groups };
}
