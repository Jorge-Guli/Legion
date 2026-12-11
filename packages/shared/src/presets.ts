import type { AgentProvider, CliModelOption, EndpointPreset } from './types.js';

export const ANTIGRAVITY_FALLBACK_MODELS: CliModelOption[] = [
  { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
  { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
  { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
  { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
  { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
  { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
  { id: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
];

export const CLAUDE_DEFAULT_MODELS: CliModelOption[] = [
  { id: 'fable:xhigh', label: 'Claude Fable (XHigh)' },
  { id: 'fable:high', label: 'Claude Fable (High)' },
  { id: 'fable:medium', label: 'Claude Fable (Medium)' },
  { id: 'fable:low', label: 'Claude Fable (Low)' },
  { id: 'opus:max', label: 'Claude Opus (Max)' },
  { id: 'opus:xhigh', label: 'Claude Opus (XHigh)' },
  { id: 'opus:high', label: 'Claude Opus (High)' },
  { id: 'opus:medium', label: 'Claude Opus (Medium)' },
  { id: 'opus:low', label: 'Claude Opus (Low)' },
  { id: 'sonnet:xhigh', label: 'Claude Sonnet (XHigh)' },
  { id: 'sonnet:high', label: 'Claude Sonnet (High)' },
  { id: 'sonnet:medium', label: 'Claude Sonnet (Medium)' },
  { id: 'sonnet:low', label: 'Claude Sonnet (Low)' },
  { id: 'haiku:medium', label: 'Claude Haiku (Medium)' },
  { id: 'haiku:low', label: 'Claude Haiku (Low)' },
  { id: 'sonnet', label: 'Claude Sonnet (Default)' },
  { id: 'opus', label: 'Claude Opus (Default)' },
  { id: 'fable', label: 'Claude Fable (Default)' },
  { id: 'haiku', label: 'Claude Haiku (Default)' },
];

export interface EndpointPresetConfig {
  id: EndpointPreset;
  label: string;
  baseUrl: string;
  requiresApiKey: boolean;
  defaultModel: string;
  description: string;
}

export const ENDPOINT_PRESETS: Record<EndpointPreset, EndpointPresetConfig> = {
  legion_free_pool: {
    id: 'legion_free_pool',
    label: 'FreeLLMAPI Integrado (Legion)',
    baseUrl: 'http://127.0.0.1:4780/v1',
    requiresApiKey: false,
    defaultModel: 'auto',
    description: 'Router local integrado en Legion (puerto 4780) con rotación y failover automático entre providers gratuitos',
  },
  freellmapi: {
    id: 'freellmapi',
    label: 'FreeLLMAPI',
    baseUrl: 'http://localhost:3001/v1',
    requiresApiKey: false,
    defaultModel: 'auto',
    description: 'FreeLLMAPI junta las capas gratis de muchos servicios. Legion trae uno integrado (cuenta "Gratis (FreeLLMAPI)"); esta opción es para uno externo en el puerto 3001.',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama Local',
    baseUrl: 'http://localhost:11434/v1',
    requiresApiKey: false,
    defaultModel: 'qwen3.5',
    description: 'Modelos locales ejecutados vía Ollama (/v1 + /api/tags)',
  },
  ollama_cloud: {
    id: 'ollama_cloud',
    label: 'Ollama Cloud',
    baseUrl: 'https://ollama.com/v1',
    requiresApiKey: true,
    defaultModel: 'qwen3-coder:480b-cloud',
    description: 'Modelos cloud alojados en Ollama.com',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    defaultModel: 'openrouter/free',
    description: 'Agregador multi-modelo OpenRouter (incluye modelos :free)',
  },
  huggingface: {
    id: 'huggingface',
    label: 'HuggingFace Router',
    baseUrl: 'https://router.huggingface.co/v1',
    requiresApiKey: true,
    defaultModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    description: 'HuggingFace Inference Providers router OpenAI-compatible',
  },
  kilocode: {
    id: 'kilocode',
    label: 'Kilo Code Gateway',
    baseUrl: 'https://ai-gateway.kilo.ai/api/v1',
    requiresApiKey: true,
    defaultModel: 'anthropic/claude-sonnet-4',
    description: 'Gateway de modelos vía Kilo AI',
  },
  opencode_zen: {
    id: 'opencode_zen',
    label: 'OpenCode Zen',
    baseUrl: 'https://opencode.ai/zen/v1',
    requiresApiKey: true,
    defaultModel: 'big-pickle',
    description: 'Endpoint oficial OpenCode Zen',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek API',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresApiKey: true,
    defaultModel: 'deepseek-v4-pro',
    description: 'API oficial de DeepSeek compatible con OpenAI',
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    requiresApiKey: true,
    defaultModel: 'llama-3.3-70b-versatile',
    description: 'Inferencia ultrarrápida LPU con tier gratuito vía Groq',
  },
  cerebras: {
    id: 'cerebras',
    label: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    requiresApiKey: true,
    defaultModel: 'qwen-3-32b',
    description: 'Inferencia Wafer-Scale con tier gratuito vía Cerebras',
  },
  google_ai_studio: {
    id: 'google_ai_studio',
    label: 'Google AI Studio',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    requiresApiKey: true,
    defaultModel: 'gemini-2.5-flash',
    description: 'Endpoint OpenAI-compatible de Gemini vía Google AI Studio',
  },
  github_models: {
    id: 'github_models',
    label: 'GitHub Models',
    baseUrl: 'https://models.inference.ai.azure.com',
    requiresApiKey: true,
    defaultModel: 'gpt-4o-mini',
    description: 'Modelos alojados con GitHub PAT vía Azure Inference',
  },
  nvidia_nim: {
    id: 'nvidia_nim',
    label: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    requiresApiKey: true,
    defaultModel: 'meta/llama-3.3-70b-instruct',
    description: 'Catálogo NVIDIA NIM con créditos gratuitos de API',
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresApiKey: true,
    defaultModel: 'codestral-latest',
    description: 'API oficial de Mistral / Codestral',
  },
  custom: {
    id: 'custom',
    label: 'Custom OpenAI-Compatible',
    baseUrl: 'http://localhost:1234/v1',
    requiresApiKey: false,
    defaultModel: 'default',
    description: 'Cualquier servidor OpenAI-compatible (LM Studio, vLLM, LiteLLM)',
  },
};

export interface AgentPreset {
  id: string;
  name: string;
  provider: Exclude<AgentProvider, 'mock'>;
  model: string;
  defaultConfigDirSuffix: string | null;
  endpointPreset?: EndpointPreset | null;
  defaultBaseUrl?: string | null;
  description: string;
}

export const DEFAULT_AGENT_PRESETS: AgentPreset[] = [
  {
    id: 'gemini-architect',
    name: 'Gemini One (Antigravity)',
    provider: 'antigravity',
    model: 'gemini-4-neon-high',
    defaultConfigDirSuffix: null,
    description: 'Tu suscripción Gemini One vía agy CLI',
  },
  {
    id: 'claude-dev-1',
    name: 'Claude Cuenta 1',
    provider: 'claude',
    model: 'sonnet',
    defaultConfigDirSuffix: '.claude',
    description: 'Perfil Claude Code por defecto (~/.claude)',
  },
  {
    id: 'claude-dev-2',
    name: 'Claude Cuenta 2',
    provider: 'claude',
    model: 'sonnet',
    defaultConfigDirSuffix: '.claude-cuenta2',
    description: 'Segundo perfil aislado vía CLAUDE_CONFIG_DIR (~/.claude-cuenta2)',
  },
  {
    id: 'opencode-deepseek',
    name: 'DeepSeek (OpenCode)',
    provider: 'opencode',
    model: 'opencode/deepseek-v4-pro',
    defaultConfigDirSuffix: null,
    description: 'DeepSeek vía OpenCode',
  },
  {
    id: 'legion-free-pool',
    name: 'Modelos gratis',
    provider: 'opencode',
    model: 'auto',
    defaultConfigDirSuffix: null,
    endpointPreset: 'legion_free_pool',
    defaultBaseUrl: 'http://127.0.0.1:4780/v1',
    description: 'Pool gratuito integrado de Legion (/v1) con failover automático',
  },
];

/** Modelo por defecto de una cuenta nueva; cada sesión puede elegir otro. */
export function defaultModelForProvider(
  provider: AgentProvider,
  endpointPreset?: EndpointPreset | null
): string {
  if (provider === 'claude') return 'sonnet';
  if (provider === 'antigravity') return 'gemini-4-neon-high';
  // Codex: sin modelo explícito usa el de la cuenta (config.toml).
  if (provider === 'codex') return 'default';
  if (provider === 'opencode') {
    return (endpointPreset && ENDPOINT_PRESETS[endpointPreset]?.defaultModel) || 'auto';
  }
  return 'mock';
}
