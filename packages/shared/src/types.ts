export type WorkspaceMode = 'git' | 'folder';

export type AgentProvider = 'antigravity' | 'claude' | 'opencode' | 'mock';

export type AgentRole = 'architect' | 'dev' | 'idle';

export type AgentStatus = 'ready' | 'working' | 'rate_limited' | 'error';

export type EndpointPreset =
  | 'legion_free_pool'
  | 'freellmapi'
  | 'ollama'
  | 'ollama_cloud'
  | 'openrouter'
  | 'huggingface'
  | 'kilocode'
  | 'opencode_zen'
  | 'deepseek'
  | 'groq'
  | 'cerebras'
  | 'google_ai_studio'
  | 'github_models'
  | 'nvidia_nim'
  | 'mistral'
  | 'custom';

export type RouterStrategy = 'priority' | 'fastest' | 'balanced';

export interface RouterProviderEntry {
  id: string;
  name: string;
  preset: EndpointPreset;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  enabled: boolean;
  priority: number;
  requestCount: number;
  errorCount: number;
  avgLatencyMs: number | null;
  cooldownUntil: string | null;
  lastError: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RouterStatus {
  strategy: RouterStrategy;
  providers: RouterProviderEntry[];
  activeCount: number;
  coolingDownCount: number;
}

export type MessageType = 'chat' | 'task' | 'reply' | 'review' | 'handoff' | 'system';

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';

export interface Workspace {
  id: string;
  name: string;
  path: string;
  mode: WorkspaceMode;
  defaultBranch: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  provider: AgentProvider;
  model: string;
  configDir: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  endpointPreset: EndpointPreset | null;
  role: AgentRole;
  status: AgentStatus;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  workspaceId: string;
  agentId: string;
  externalSessionId: string | null;
  worktreePath: string | null;
  branchName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Thread {
  id: string;
  workspaceId: string;
  title: string;
  createdAt: string;
}

export interface Message {
  id: string;
  workspaceId: string;
  /** Hilo del proyecto al que pertenece el mensaje. */
  threadId: string | null;
  fromId: string;
  toId: string;
  type: MessageType;
  content: string;
  metadataJson: string | null;
  createdAt: string;
}

export interface Task {
  id: string;
  workspaceId: string;
  title: string;
  description: string;
  assignedAgentId: string | null;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}

export interface FileLock {
  id: string;
  workspaceId: string;
  filePath: string;
  agentId: string;
  reason: string;
  expiresAt: string;
  createdAt: string;
}

export interface DevSessionSnapshot {
  agentId: string;
  agentName: string;
  provider: AgentProvider;
  model: string;
  externalSessionId: string | null;
  worktreePath: string | null;
  branchName: string | null;
  gitStatusSummary: string | null;
}

export interface HandoffPacket {
  workspaceId: string;
  workspaceName: string;
  workspacePath: string;
  workspaceMode: WorkspaceMode;
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string;
  toAgentName: string;
  reason: string;
  timestamp: string;
  activeTasks: Task[];
  recentMessages: Message[];
  activeLocks: FileLock[];
  devSessions: DevSessionSnapshot[];
}

export interface CliInfo {
  provider: Exclude<AgentProvider, 'mock'>;
  installed: boolean;
  executablePath: string | null;
  version: string | null;
}

export interface CliModelOption {
  id: string;
  label: string;
}

export interface WorktreeDiff {
  agentId: string;
  agentName: string;
  branchName: string | null;
  worktreePath: string;
  statusLines: string[];
  diffText: string;
  hasChanges: boolean;
}

export type WsEvent =
  | { type: 'agent:status'; agent: AgentProfile }
  | { type: 'agent:rate_limited'; agent: AgentProfile; reason: string }
  | { type: 'message:created'; message: Message }
  | { type: 'handoff:completed'; packet: HandoffPacket; message: Message }
  | { type: 'task:updated'; task: Task }
  | { type: 'lock:updated'; workspaceId: string; locks: FileLock[] }
  | { type: 'diff:updated'; workspaceId: string; agentId: string }
  | { type: 'swarm:updated'; swarm: Swarm }
  | { type: 'swarm:member_updated'; member: SwarmMember }
  | { type: 'swarm:board_message'; message: BoardMessage }
  | { type: 'swarm:channel_created'; channel: SwarmChannel }
  | { type: 'specialist:updated'; specialist: Specialist }
  | { type: 'specialist:deleted'; specialistId: string };

// --- Hermes 2-Layer Specialists (v0.4) ---

export type SpecialistPermissionMode = 'plan' | 'acceptEdits';

export interface Specialist {
  id: string;
  slug: string;
  name: string;
  description: string;
  systemPrompt: string;
  accountId: string;
  modelOverride: string | null;
  permissionMode: SpecialistPermissionMode;
  useWorktree: boolean;
  isPrimary: boolean;
  /** Proyecto al que pertenece el agente; null = disponible en todos los proyectos. */
  workspaceId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SpecialistSession {
  id: string;
  workspaceId: string;
  specialistId: string;
  externalSessionId: string | null;
  worktreePath: string | null;
  branchName: string | null;
  createdAt: string;
  updatedAt: string;
}

// --- Swarm Board Engine (v0.2) ---

export type SwarmMemberState = 'waiting' | 'working' | 'stopped' | 'rate_limited' | 'killed';

export type SwarmMemberRole = 'coordinator' | 'worker' | 'verifier';

export type SwarmWorkspaceMode = 'inherit' | 'worktree';

export type SwarmStatus = 'active' | 'paused' | 'done';

export interface Swarm {
  id: string;
  workspaceId: string;
  title: string;
  status: SwarmStatus;
  maxTurns: number;
  turnCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SwarmChannel {
  id: string;
  swarmId: string;
  name: string;
  topic: string;
  archived: boolean;
  createdAt: string;
}

export interface SwarmMember {
  id: string;
  swarmId: string;
  name: string;
  agentId: string;
  modelOverride: string | null;
  role: SwarmMemberRole;
  brief: string;
  workspaceMode: SwarmWorkspaceMode;
  worktreePath: string | null;
  branchName: string | null;
  channels: string[];
  state: SwarmMemberState;
  lastReadSeq: number;
  externalSessionId: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BoardMessage {
  id: string;
  swarmId: string;
  seq: number;
  channel: string;
  authorName: string;
  authorAgentId: string | null;
  text: string;
  mentions: string[];
  isDone: boolean;
  isStall: boolean;
  createdAt: string;
}

// --- Account info (login identity + usage) ---

export interface AccountIdentity {
  loggedIn: boolean;
  email: string | null;
  orgName: string | null;
  plan: string | null;
  authMethod: string | null;
  error: string | null;
}

export type UsageWindow = '5h' | 'weekly' | 'other';

export interface UsageBucket {
  id: string;
  group: string | null;
  label: string;
  window: UsageWindow;
  /** Fracción restante 0..1 (solo cuando el proveedor la expone oficialmente). */
  remainingFraction: number | null;
  /** Tokens consumidos (estimación local, cuando no hay dato oficial de restante). */
  usedTokens: number | null;
  resetTime: string | null;
}

export interface AccountUsage {
  source: 'agy-quota' | 'claude-local' | 'none';
  /** true = número estimado localmente, no dato oficial del proveedor. */
  estimated: boolean;
  buckets: UsageBucket[];
  note: string | null;
}

export interface AccountInfo {
  agentId: string;
  identity: AccountIdentity | null;
  usage: AccountUsage | null;
  fetchedAt: string;
}
