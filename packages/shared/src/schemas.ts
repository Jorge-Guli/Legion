import { z } from 'zod';

export const WorkspaceModeSchema = z.enum(['git', 'folder']);
export const AgentProviderSchema = z.enum(['antigravity', 'claude', 'opencode', 'codex', 'qwen', 'mock']);
export const AgentStatusSchema = z.enum(['ready', 'working', 'rate_limited', 'error']);
export const EndpointPresetSchema = z.enum([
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
  favorite: z.boolean().optional(),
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

export const UpdateWorkspaceSchema = z.object({
  extraDirs: z.array(z.string().min(1)).max(20),
});

export const ApprovalDecisionSchema = z.object({
  approve: z.boolean(),
  /** Respuestas a las preguntas del CLI (texto de la pregunta → opción elegida). */
  answers: z.record(z.string(), z.string()).optional(),
});
