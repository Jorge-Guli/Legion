import { z } from 'zod';

export const WorkspaceModeSchema = z.enum(['git', 'folder']);
export const AgentProviderSchema = z.enum(['antigravity', 'claude', 'opencode', 'mock']);
export const AgentRoleSchema = z.enum(['architect', 'dev', 'idle']);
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
export const MessageTypeSchema = z.enum(['chat', 'task', 'reply', 'review', 'handoff', 'system']);
export const TaskStatusSchema = z.enum(['todo', 'in_progress', 'review', 'done']);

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
  role: AgentRoleSchema.optional(),
});

export const UpdateAgentSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  model: z.string().min(1).max(120).optional(),
  configDir: z.string().nullable().optional(),
  baseUrl: z.string().url().nullable().optional(),
  apiKey: z.string().nullable().optional(),
  endpointPreset: EndpointPresetSchema.nullable().optional(),
  role: AgentRoleSchema.optional(),
  status: AgentStatusSchema.optional(),
  lastError: z.string().nullable().optional(),
});

export const DiscoverModelsSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
});

export const ChatRequestSchema = z.object({
  message: z.string().min(1),
  /** Agente (id o slug) que recibe el mensaje; si falta, el primero disponible. */
  agentId: z.string().min(1).optional(),
  /** Hilo del proyecto; si falta, el hilo General. */
  threadId: z.string().min(1).optional(),
});

export const ThreadSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

export const HandoffRequestSchema = z.object({
  toAgentId: z.string().min(1),
  reason: z.string().min(1).optional(),
  injectBriefing: z.boolean().optional(),
});

export const DispatchDevSchema = z.object({
  agentId: z.string().min(1),
  prompt: z.string().min(1),
  taskTitle: z.string().min(1).max(200).optional(),
  fromAgentId: z.string().min(1).optional(),
});

export const MergeWorktreeSchema = z.object({
  agentId: z.string().min(1),
});

export const CreateTaskSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().default(''),
  assignedAgentId: z.string().nullable().optional(),
  status: TaskStatusSchema.optional(),
});

export const AcquireLockSchema = z.object({
  filePath: z.string().min(1),
  agentId: z.string().min(1),
  reason: z.string().default('Editing file'),
  ttlMinutes: z.number().int().min(1).max(240).optional(),
});

// --- Swarm Board Engine (v0.2) ---

export const SwarmMemberStateSchema = z.enum(['waiting', 'working', 'stopped', 'rate_limited', 'killed']);
export const SwarmMemberRoleSchema = z.enum(['coordinator', 'worker', 'verifier']);
export const SwarmWorkspaceModeSchema = z.enum(['inherit', 'worktree']);
export const SwarmStatusSchema = z.enum(['active', 'paused', 'done']);

export const SWARM_MEMBER_NAME_REGEX = /^[a-z0-9][a-z0-9_-]{0,23}$/;

export const CreateSwarmSchema = z.object({
  title: z.string().min(1).max(200),
  maxTurns: z.number().int().min(1).max(500).optional(),
});

export const AddSwarmMemberSchema = z.object({
  name: z
    .string()
    .regex(SWARM_MEMBER_NAME_REGEX, 'Member name must match ^[a-z0-9][a-z0-9_-]{0,23}$')
    .refine((val) => val !== 'all' && val !== 'human', 'Member name cannot be "all" or "human"'),
  agentId: z.string().min(1),
  modelOverride: z.string().min(1).max(120).nullable().optional(),
  role: SwarmMemberRoleSchema.optional(),
  brief: z.string().min(1),
  workspaceMode: SwarmWorkspaceModeSchema.optional(),
  channels: z.array(z.string().min(1).max(64)).optional(),
});

export const PostBoardMessageSchema = z.object({
  authorName: z.string().min(1).optional(),
  authorAgentId: z.string().min(1).nullable().optional(),
  text: z.string().min(1),
  channel: z.string().min(1).max(64).optional(),
});

export const SwitchMemberAccountSchema = z.object({
  newAgentId: z.string().min(1),
  reason: z.string().min(1).optional(),
});

export const CreateChannelSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/, 'Channel name must be lowercase alphanumeric with - or _'),
  topic: z.string().max(300).optional(),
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

export const SetRouterStrategySchema = z.object({
  strategy: RouterStrategySchema,
});

// --- Hermes 2-Layer Specialists (v0.4) ---

export const SpecialistPermissionModeSchema = z.enum(['plan', 'acceptEdits']);

export const CreateSpecialistSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/, 'Slug must match ^[a-z0-9][a-z0-9_-]{0,47}$')
    .optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(''),
  /** Instrucciones del agente; vacío = agente genérico, como hablar directo con el CLI. */
  systemPrompt: z.string().default(''),
  workspaceId: z.string().min(1).nullable().optional(),
  accountId: z.string().min(1),
  modelOverride: z.string().min(1).max(120).nullable().optional(),
  permissionMode: SpecialistPermissionModeSchema.optional(),
  useWorktree: z.boolean().optional(),
  isPrimary: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

export const UpdateSpecialistSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  systemPrompt: z.string().optional(),
  accountId: z.string().min(1).optional(),
  modelOverride: z.string().min(1).max(120).nullable().optional(),
  permissionMode: SpecialistPermissionModeSchema.optional(),
  useWorktree: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

export const DelegateTaskSchema = z.object({
  specialistSlug: z.string().min(1),
  prompt: z.string().min(1),
  taskTitle: z.string().min(1).max(200).optional(),
  fromSlug: z.string().min(1).optional(),
});

export const SwitchSpecialistAccountSchema = z.object({
  accountId: z.string().min(1),
  reason: z.string().min(1).optional(),
});
