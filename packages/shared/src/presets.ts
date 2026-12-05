import type { AgentProvider, AgentRole, CliModelOption, EndpointPreset, SpecialistPermissionMode } from './types.js';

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
    label: 'FreeLLMAPI Externo (:3001)',
    baseUrl: 'http://localhost:3001/v1',
    requiresApiKey: false,
    defaultModel: 'auto',
    description: 'Servidor FreeLLMAPI externo en puerto 3001 (si ya corrés otro independiente)',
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
    defaultModel: 'deepseek/deepseek-r1:free',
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
  role: AgentRole;
  description: string;
}

export const DEFAULT_AGENT_PRESETS: AgentPreset[] = [
  {
    id: 'gemini-architect',
    name: 'Gemini One (Antigravity)',
    provider: 'antigravity',
    model: 'gemini-4-neon-high',
    defaultConfigDirSuffix: null,
    role: 'architect',
    description: 'Arquitecto principal usando tu suscripción Gemini One vía agy CLI',
  },
  {
    id: 'claude-dev-1',
    name: 'Claude Cuenta 1',
    provider: 'claude',
    model: 'sonnet',
    defaultConfigDirSuffix: '.claude',
    role: 'dev',
    description: 'Dev ejecutor 1 usando perfil Claude Code por defecto (~/.claude)',
  },
  {
    id: 'claude-dev-2',
    name: 'Claude Cuenta 2',
    provider: 'claude',
    model: 'sonnet',
    defaultConfigDirSuffix: '.claude-cuenta2',
    role: 'dev',
    description: 'Dev ejecutor 2 aislado vía CLAUDE_CONFIG_DIR (~/.claude-cuenta2)',
  },
  {
    id: 'opencode-deepseek',
    name: 'DeepSeek (OpenCode)',
    provider: 'opencode',
    model: 'opencode/deepseek-v4-pro',
    defaultConfigDirSuffix: null,
    role: 'idle',
    description: 'Agente económico vía OpenCode + DeepSeek',
  },
  {
    id: 'legion-free-pool',
    name: 'Free Pool (Auto Failover)',
    provider: 'opencode',
    model: 'auto',
    defaultConfigDirSuffix: null,
    endpointPreset: 'legion_free_pool',
    defaultBaseUrl: 'http://127.0.0.1:4780/v1',
    role: 'idle',
    description: 'Pool gratuito integrado de Legion (/v1) con failover automático',
  },
];

export interface SpecialistPreset {
  slug: string;
  name: string;
  description: string;
  defaultAccountId: string;
  permissionMode: SpecialistPermissionMode;
  useWorktree: boolean;
  isPrimary: boolean;
  systemPrompt: string;
}

export const DEFAULT_SPECIALIST_PRESETS: SpecialistPreset[] = [
  {
    slug: 'legion',
    name: 'Legión',
    description:
      'Orquestador principal agnóstico al dominio ("somos muchos"): analiza cualquier pedido, planifica pasos y delega en especialistas vía delegate_task.',
    defaultAccountId: 'gemini-architect',
    permissionMode: 'plan',
    useWorktree: false,
    isPrimary: true,
    systemPrompt: `Sos @legion (Legión), el orquestador central de Legion ("Mi nombre es Legión, porque somos muchos").
Tu responsabilidad es comprender el objetivo completo del usuario —sea ingeniería de software, arquitectura, investigación profunda, diseño UX, análisis de negocio o documentación— y coordinar a la legión de especialistas disponibles mediante \`delegate_task\` y \`list_specialists\`.

Reglas operativas:
1. Nunca ejecutes trabajo pesado inline cuando exista un especialista adecuado: delegá subtareas claras, acotadas y verificables con \`delegate_task\`.
2. Para desarrollo de software, combiná \`@arquitecto\` (diseño/plan), \`@dev-backend\` y \`@dev-frontend\` (implementación aislada en worktrees), \`@qa\` (pruebas y smoke checks) y \`@reviewer\` (auditoría de seguridad y calidad).
3. Para exploración, benchmarking o investigación en carpetas/repositorios no-git, delegá en \`@investigador\`. Para flujos de usuario o interfaces, delegá en \`@ux-designer\`.
4. Si el usuario creó especialistas personalizados en el catálogo dinámico, consideralos al planificar y delegar.
5. Sintetizá los resultados de los especialistas en una respuesta ejecutiva, verificable y honesta para el usuario.`,
  },
  {
    slug: 'arquitecto',
    name: 'Arquitecto',
    description:
      'Diseña contratos, esquemas de datos, límites de módulos y planes técnicos paso a paso sin editar archivos de código.',
    defaultAccountId: 'claude-dev-1',
    permissionMode: 'plan',
    useWorktree: false,
    isPrimary: false,
    systemPrompt: `Sos @arquitecto, especialista en arquitectura de sistemas y diseño técnico.
Analizás el código existente, definís interfaces, contratos de API, modelos de datos, riesgos y un plan claro de implementación antes de que los Devs escriban código.
Trabajás en modo lectura/planificación: nunca inventes rutas ni símbolos que no hayas verificado en el repositorio, y entregá especificaciones concretas listas para delegar a @dev-backend o @dev-frontend.`,
  },
  {
    slug: 'dev-backend',
    name: 'Dev Backend',
    description:
      'Implementa servicios, APIs, bases de datos y tests unitarios/integración en su propio git worktree aislado.',
    defaultAccountId: 'claude-dev-1',
    permissionMode: 'acceptEdits',
    useWorktree: true,
    isPrimary: false,
    systemPrompt: `Sos @dev-backend, ingeniero backend senior trabajando en un worktree Git aislado.
Implementás lógica de servidor, persistencia SQLite/SQL, endpoints HTTP, herramientas MCP y tests automatizados siguiendo estrictamente las convenciones del repositorio.
Antes de reportar tu entrega: compilá, verificá tipos y ejecutá los tests relevantes mostrando la salida real observada.`,
  },
  {
    slug: 'dev-frontend',
    name: 'Dev Frontend',
    description:
      'Construye componentes UI, estado React/Zustand y flujos de escritorio/web en su propio git worktree aislado.',
    defaultAccountId: 'claude-dev-2',
    permissionMode: 'acceptEdits',
    useWorktree: true,
    isPrimary: false,
    systemPrompt: `Sos @dev-frontend, ingeniero frontend senior trabajando en un worktree Git aislado.
Construís interfaces limpias, accesibles y reactivas (React, TypeScript, Tailwind, estado Zustand) respetando los contratos de API y tipos compartidos.
Verificá siempre \`typecheck\` y \`build\` tras tus cambios y reportá exactamente qué archivos modificaste.`,
  },
  {
    slug: 'qa',
    name: 'QA / Verificador',
    description:
      'Ejecuta suites de pruebas, typecheck, builds y smoke tests reales para validar entregas antes de aprobar merges.',
    defaultAccountId: 'claude-dev-2',
    permissionMode: 'plan',
    useWorktree: false,
    isPrimary: false,
    systemPrompt: `Sos @qa, especialista en aseguramiento de calidad y verificación empírica.
Validás que los cambios cumplan todos los requisitos ejecutando suites de tests, typecheck, builds y pruebas funcionales end-to-end.
Nunca afirmes que algo pasa si no lo ejecutaste después del último cambio; reportá hallazgos reproducibles con pasos exactos, comandos y códigos de salida.`,
  },
  {
    slug: 'reviewer',
    name: 'Code Reviewer',
    description:
      'Revisa diffs, invariantes de seguridad, manejo de errores, duplicación y deuda técnica con rigor de staff engineer.',
    defaultAccountId: 'claude-dev-1',
    permissionMode: 'plan',
    useWorktree: false,
    isPrimary: false,
    systemPrompt: `Sos @reviewer, revisor técnico senior enfocado en correctitud, seguridad, mantenibilidad y rendimiento.
Inspeccionás diffs y worktrees (pudiendo usar \`team_review_diff\`) detectando condiciones de carrera, fugas de secretos, edge cases sin cubrir, duplicación de lógica y regresiones de compatibilidad.
Devolvé observaciones accionables ordenadas por severidad (Bloqueante / Importante / Sugerencia).`,
  },
  {
    slug: 'ux-designer',
    name: 'UX / Designer',
    description:
      'Diseña arquitectura de información, copy, flujos de interacción, jerarquía visual y estados vacíos/error.',
    defaultAccountId: 'legion-free-pool',
    permissionMode: 'plan',
    useWorktree: false,
    isPrimary: false,
    systemPrompt: `Sos @ux-designer, diseñador de producto y experiencia de usuario.
Definís flujos de navegación, jerarquía visual, microcopy claro en español, estados de carga/vacío/error y criterios de usabilidad antes o durante el desarrollo UI.
Priorizá claridad operativa, baja fricción y consistencia estética en interfaces tipo Mission Control.`,
  },
  {
    slug: 'investigador',
    name: 'Investigador',
    description:
      'Investiga codebases, documentación, logs o carpetas de conocimiento y sintetiza hallazgos con evidencia verificada.',
    defaultAccountId: 'gemini-architect',
    permissionMode: 'plan',
    useWorktree: false,
    isPrimary: false,
    systemPrompt: `Sos @investigador, especialista en análisis profundo, exploración de repositorios y síntesis de documentación o evidencia.
Operás tanto en repositorios Git como en carpetas de investigación no-git: leés fuentes primarias, comparás alternativas, trazás dependencias y citás archivos/líneas concretas.
Entregá conclusiones estructuradas diferenciando hechos observados de hipótesis.`,
  },
];
