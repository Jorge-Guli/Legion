import { z } from 'zod';

export const WorkspaceModeSchema = z.enum(['git', 'folder']);
export const AgentProviderSchema = z.enum(['antigravity', 'claude', 'opencode', 'codex', 'mock']);
export const AgentStatusSchema = z.enum(['ready', 'working', 'rate_limited', 'error']);
export const EndpointPresetSchema = z.enum([
  'legion_free_pool',
  'freellmapi',
  'ollama',
  'ollama_cloud',
  'openrouter',
  'huggingface',
  'kilocode',
  'opencode_zen',
  'deepseek',
  'groq',
  'cerebras',
  'google_ai_studio',
  'github_models',
  'nvidia_nim',
  'mistral',
  'custom',
]);
export const RouterStrategySchema = z.enum(['priority', 'fastest', 'balanced']);
export const PermissionModeSchema = z.enum(['plan', 'auto', 'bypass']);

export const CreateWorkspaceSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  path: z.string().min(1),
  mode: WorkspaceModeSchema.optional(),
});

export const CreateAgentSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(120),
  provider: AgentProviderSchema,
  model: z.string().min(1).max(120).optional(),
  configDir: z.string().nullable().optional(),
  baseUrl: z.string().url().nullable().optional(),
  apiKey: z.string().nullable().optional(),
  endpointPreset: EndpointPresetSchema.nullable().optional(),
});

export const UpdateAgentSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  model: z.string().min(1).max(120).optional(),
  configDir: z.string().nullable().optional(),
  baseUrl: z.string().url().nullable().optional(),
  apiKey: z.string().nullable().optional(),
  endpointPreset: EndpointPresetSchema.nullable().optional(),
  status: AgentStatusSchema.optional(),
  lastError: z.string().nullable().optional(),
});

export const DiscoverModelsSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
});

export const CreateSessionSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  accountId: z.string().min(1).nullable().optional(),
  model: z.string().min(1).max(200).nullable().optional(),
  permissionMode: PermissionModeSchema.optional(),
});

export const UpdateSessionSchema = CreateSessionSchema;

/** Mensaje a una sesión. Si trae cuenta/modelo/permisos, la sesión queda con esos valores. */
export const SendMessageSchema = z.object({
  message: z.string().min(1).max(100_000),
  accountId: z.string().min(1).optional(),
  model: z.string().min(1).max(200).nullable().optional(),
  permissionMode: PermissionModeSchema.optional(),
});

// --- Free Pool Router (v0.3) ---

export const CreateRouterProviderSchema = z.object({
  name: z.string().min(1).max(120),
  preset: EndpointPresetSchema,
  baseUrl: z.string().url(),
  model: z.string().min(1).max(200),
  apiKey: z.string().nullable().optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(10000).optional(),
});

export const UpdateRouterProviderSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  preset: EndpointPresetSchema.optional(),
  baseUrl: z.string().url().optional(),
  model: z.string().min(1).max(200).optional(),
  apiKey: z.string().nullable().optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(10000).optional(),
});

/** Suma un modelo de una conexión al pool "Modelos gratis". */
export const AddPoolModelSchema = z.object({
  agentId: z.string().min(1),
  model: z.string().min(1).max(200),
});

export const SetRouterStrategySchema = z.object({
  strategy: RouterStrategySchema,
});

export const UpdateWorkspaceSchema = z.object({
  extraDirs: z.array(z.string().min(1)).max(20),
});

export const ApprovalDecisionSchema = z.object({
  approve: z.boolean(),
  /** Respuestas a las preguntas del CLI (texto de la pregunta → opción elegida). */
  answers: z.record(z.string(), z.string()).optional(),
});
