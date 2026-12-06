import type {
  Thread,
  AccountInfo,
  AgentProfile,
  AgentProvider,
  AgentRole,
  AgentStatus,
  BoardMessage,
  CliInfo,
  CliModelOption,
  EndpointPreset,
  FileLock,
  HandoffPacket,
  Message,
  RouterProviderEntry,
  RouterStatus,
  RouterStrategy,
  Session,
  Specialist,
  SpecialistPermissionMode,
  Swarm,
  SwarmChannel,
  SwarmMember,
  SwarmMemberRole,
  SwarmWorkspaceMode,
  Task,
  TaskStatus,
  Workspace,
  WorkspaceMode,
  WorktreeDiff,
} from '@legion/shared';

function getApiBaseUrl(): string {
  if (typeof window !== 'undefined' && window.legion?.apiUrl) {
    return window.legion.apiUrl;
  }
  return 'http://127.0.0.1:4780';
}

export function getWsUrl(): string {
  if (typeof window !== 'undefined' && window.legion?.wsUrl) {
    return window.legion.wsUrl;
  }
  return 'ws://127.0.0.1:4780/ws';
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Error HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  return data as T;
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  version: string;
  timestamp: string;
}

export interface LockAcquireResponse {
  acquired: boolean;
  lock: FileLock | null;
  conflict: FileLock | null;
}

export interface ChatResponse {
  userMessage: Message;
  replyMessage: Message;
}

export interface HandoffResponse {
  packet: HandoffPacket;
  message: Message;
  briefingAck: string | null;
}

export interface DispatchResponse {
  message: Message;
  externalSessionId: string | null;
  worktreePath: string;
  branchName: string | null;
}

export interface MergeResponse {
  merged: boolean;
  message: string;
  conflictedFiles: string[];
}

export interface SwarmDetailResponse {
  swarm: Swarm;
  channels: SwarmChannel[];
  members: SwarmMember[];
  messages: BoardMessage[];
}

export interface CheckStallResponse {
  stalled: boolean;
  message: BoardMessage | null;
}

export interface DiscoverModelsResponse {
  models: string[];
  source?: 'openai' | 'ollama';
  error?: string;
}

export interface SwitchSpecialistAccountResponse {
  specialist: Specialist;
  message: Message;
  briefing: string;
}

export interface DelegateTaskResponse {
  specialist: Specialist;
  account: AgentProfile;
  message: Message;
  externalSessionId: string | null;
  worktreePath: string;
  branchName: string | null;
}

export const api = {
  health(): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health');
  },

  async getClis(): Promise<CliInfo[]> {
    const data = await request<{ clis: CliInfo[] }>('/api/system/clis');
    return data.clis;
  },

  async getCliModels(refresh = false): Promise<Record<string, CliModelOption[]>> {
    const query = refresh ? '?refresh=true' : '';
    const data = await request<{ models: Record<string, CliModelOption[]> }>(
      `/api/system/cli-models${query}`
    );
    return data.models;
  },

  discoverProviderModels(baseUrl: string, apiKey?: string): Promise<DiscoverModelsResponse> {
    return request<DiscoverModelsResponse>('/api/providers/models', {
      method: 'POST',
      body: JSON.stringify({
        baseUrl,
        ...(apiKey !== undefined ? { apiKey } : {}),
      }),
    });
  },

  async getWorkspaces(): Promise<Workspace[]> {
    const data = await request<{ workspaces: Workspace[] }>('/api/workspaces');
    return data.workspaces;
  },

  async createWorkspace(input: {
    path: string;
    name?: string;
    mode?: WorkspaceMode;
  }): Promise<Workspace> {
    const data = await request<{ workspace: Workspace }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.workspace;
  },

  deleteWorkspace(id: string): Promise<{ deleted: boolean }> {
    return request<{ deleted: boolean }>(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async getAgents(): Promise<AgentProfile[]> {
    const data = await request<{ agents: AgentProfile[] }>('/api/agents');
    return data.agents;
  },

  async createAgent(input: {
    id?: string;
    name: string;
    provider: AgentProvider;
    model?: string;
    configDir?: string | null;
    baseUrl?: string | null;
    apiKey?: string | null;
    endpointPreset?: EndpointPreset | null;
    role?: AgentRole;
  }): Promise<AgentProfile> {
    const data = await request<{ agent: AgentProfile }>('/api/agents', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.agent;
  },

  async updateAgent(
    id: string,
    patch: {
      name?: string;
      model?: string;
      configDir?: string | null;
      baseUrl?: string | null;
      apiKey?: string | null;
      endpointPreset?: EndpointPreset | null;
      role?: AgentRole;
      status?: AgentStatus;
      lastError?: string | null;
    }
  ): Promise<AgentProfile> {
    const data = await request<{ agent: AgentProfile }>(`/api/agents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return data.agent;
  },

  getSkills(workspaceId: string): Promise<{
    project: Array<{ name: string; description: string }>;
    available: Array<{ name: string; description: string }>;
  }> {
    return request(`/api/workspaces/${encodeURIComponent(workspaceId)}/skills`);
  },

  installSkill(workspaceId: string, name: string): Promise<unknown> {
    return request(`/api/workspaces/${encodeURIComponent(workspaceId)}/skills`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  async getAccountInfo(id: string, refresh = false): Promise<AccountInfo> {
    const data = await request<{ info: AccountInfo }>(
      `/api/agents/${encodeURIComponent(id)}/info${refresh ? '?refresh=1' : ''}`
    );
    return data.info;
  },

  deleteAgent(id: string): Promise<{ deleted: boolean }> {
    return request<{ deleted: boolean }>(`/api/agents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async getMessages(workspaceId: string): Promise<Message[]> {
    const data = await request<{ messages: Message[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/messages`
    );
    return data.messages;
  },

  async getSessions(workspaceId: string): Promise<Session[]> {
    const data = await request<{ sessions: Session[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/sessions`
    );
    return data.sessions;
  },

  async getTasks(workspaceId: string): Promise<Task[]> {
    const data = await request<{ tasks: Task[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/tasks`
    );
    return data.tasks;
  },

  async createTask(
    workspaceId: string,
    input: {
      title: string;
      description?: string;
      assignedAgentId?: string | null;
      status?: TaskStatus;
    }
  ): Promise<Task> {
    const data = await request<{ task: Task }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/tasks`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.task;
  },

  async getLocks(workspaceId: string): Promise<FileLock[]> {
    const data = await request<{ locks: FileLock[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/locks`
    );
    return data.locks;
  },

  async acquireLock(
    workspaceId: string,
    input: { filePath: string; agentId: string; reason?: string; ttlMinutes?: number }
  ): Promise<LockAcquireResponse> {
    const res = await fetch(`${getApiBaseUrl()}/api/workspaces/${encodeURIComponent(workspaceId)}/locks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = (await res.json()) as LockAcquireResponse & { error?: string };
    if (!res.ok && res.status !== 409) {
      throw new Error(data.error || `Error HTTP ${res.status}`);
    }
    return data;
  },

  releaseLock(workspaceId: string, filePath: string, agentId?: string): Promise<{ released: boolean }> {
    const params = new URLSearchParams({ filePath });
    if (agentId) params.set('agentId', agentId);
    return request<{ released: boolean }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/locks?${params.toString()}`,
      { method: 'DELETE' }
    );
  },

  async getDiffs(workspaceId: string): Promise<WorktreeDiff[]> {
    const data = await request<{ diffs: WorktreeDiff[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/diffs`
    );
    return data.diffs;
  },

  async getThreads(workspaceId: string): Promise<Thread[]> {
    const data = await request<{ threads: Thread[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/threads`
    );
    return data.threads;
  },

  async createThread(workspaceId: string, title: string): Promise<Thread> {
    const data = await request<{ thread: Thread }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/threads`,
      { method: 'POST', body: JSON.stringify({ title }) }
    );
    return data.thread;
  },

  async renameThread(threadId: string, title: string): Promise<Thread> {
    const data = await request<{ thread: Thread }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    });
    return data.thread;
  },

  deleteThread(threadId: string): Promise<{ deleted: boolean }> {
    return request<{ deleted: boolean }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
    });
  },

  sendChat(
    workspaceId: string,
    message: string,
    agentId?: string,
    threadId?: string
  ): Promise<ChatResponse> {
    return request<ChatResponse>(`/api/workspaces/${encodeURIComponent(workspaceId)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message, agentId, threadId }),
    });
  },

  handoffArchitect(
    workspaceId: string,
    input: { toAgentId: string; reason?: string; injectBriefing?: boolean }
  ): Promise<HandoffResponse> {
    return request<HandoffResponse>(`/api/workspaces/${encodeURIComponent(workspaceId)}/handoff`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  dispatchDev(
    workspaceId: string,
    input: { agentId: string; prompt: string; taskTitle?: string; fromAgentId?: string }
  ): Promise<DispatchResponse> {
    return request<DispatchResponse>(`/api/workspaces/${encodeURIComponent(workspaceId)}/dispatch`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async mergeWorktree(workspaceId: string, agentId: string): Promise<MergeResponse> {
    const res = await fetch(`${getApiBaseUrl()}/api/workspaces/${encodeURIComponent(workspaceId)}/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId }),
    });
    const data = (await res.json()) as MergeResponse & { error?: string };
    if (!res.ok && res.status !== 409) {
      throw new Error(data.error || `Error HTTP ${res.status}`);
    }
    return data;
  },

  // --- Swarm Board Engine (v0.2) ---

  async getSwarms(workspaceId: string): Promise<Swarm[]> {
    const data = await request<{ swarms: Swarm[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/swarms`
    );
    return data.swarms;
  },

  async createSwarm(
    workspaceId: string,
    input: { title: string; maxTurns?: number }
  ): Promise<Swarm> {
    const data = await request<{ swarm: Swarm }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/swarms`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.swarm;
  },

  getSwarmDetail(swarmId: string): Promise<SwarmDetailResponse> {
    return request<SwarmDetailResponse>(`/api/swarms/${encodeURIComponent(swarmId)}`);
  },

  async addSwarmMember(
    swarmId: string,
    input: {
      name: string;
      agentId: string;
      role?: SwarmMemberRole;
      brief: string;
      workspaceMode?: SwarmWorkspaceMode;
      channels?: string[];
      modelOverride?: string | null;
    }
  ): Promise<SwarmMember> {
    const data = await request<{ member: SwarmMember }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/members`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.member;
  },

  async switchSwarmMemberAccount(
    swarmId: string,
    memberName: string,
    input: { newAgentId: string; reason?: string }
  ): Promise<SwarmMember> {
    const data = await request<{ member: SwarmMember }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/members/${encodeURIComponent(memberName)}/switch-account`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.member;
  },

  async killSwarmMember(swarmId: string, memberName: string): Promise<SwarmMember> {
    const data = await request<{ member: SwarmMember }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/members/${encodeURIComponent(memberName)}`,
      {
        method: 'DELETE',
      }
    );
    return data.member;
  },

  async postBoardMessage(
    swarmId: string,
    input: { text: string; channel?: string; authorName?: string; authorAgentId?: string | null }
  ): Promise<BoardMessage> {
    const data = await request<{ message: BoardMessage }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.message;
  },

  async createSwarmChannel(
    swarmId: string,
    input: { name: string; topic?: string }
  ): Promise<SwarmChannel> {
    const data = await request<{ channel: SwarmChannel }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/channels`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.channel;
  },

  async pauseSwarm(swarmId: string): Promise<Swarm> {
    const data = await request<{ swarm: Swarm }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/pause`,
      { method: 'POST' }
    );
    return data.swarm;
  },

  async resumeSwarm(swarmId: string): Promise<Swarm> {
    const data = await request<{ swarm: Swarm }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/resume`,
      { method: 'POST' }
    );
    return data.swarm;
  },

  checkSwarmStall(swarmId: string): Promise<CheckStallResponse> {
    return request<CheckStallResponse>(
      `/api/swarms/${encodeURIComponent(swarmId)}/check-stall`,
      { method: 'POST' }
    );
  },

  // --- Free Pool Router (v0.3) ---

  getRouterStatus(): Promise<RouterStatus> {
    return request<RouterStatus>('/api/router');
  },

  async addRouterProvider(input: {
    name: string;
    preset: EndpointPreset;
    baseUrl: string;
    model: string;
    apiKey?: string | null;
    enabled?: boolean;
    priority?: number;
  }): Promise<RouterProviderEntry> {
    const data = await request<{ provider: RouterProviderEntry }>('/api/router/providers', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.provider;
  },

  async updateRouterProvider(
    id: string,
    patch: {
      name?: string;
      preset?: EndpointPreset;
      baseUrl?: string;
      model?: string;
      apiKey?: string | null;
      enabled?: boolean;
      priority?: number;
    }
  ): Promise<RouterProviderEntry> {
    const data = await request<{ provider: RouterProviderEntry }>(
      `/api/router/providers/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.provider;
  },

  deleteRouterProvider(id: string): Promise<{ deleted: boolean }> {
    return request<{ deleted: boolean }>(`/api/router/providers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async setRouterStrategy(strategy: RouterStrategy): Promise<RouterStatus> {
    const data = await request<{ strategy: RouterStrategy; status: RouterStatus }>(
      '/api/router/strategy',
      {
        method: 'POST',
        body: JSON.stringify({ strategy }),
      }
    );
    return data.status;
  },

  async resetRouterCooldown(id: string): Promise<RouterProviderEntry> {
    const data = await request<{ provider: RouterProviderEntry }>(
      `/api/router/providers/${encodeURIComponent(id)}/reset-cooldown`,
      { method: 'POST' }
    );
    return data.provider;
  },

  // --- Hermes 2-Layer Specialists (v0.4) ---

  async getSpecialists(): Promise<Specialist[]> {
    const data = await request<{ specialists: Specialist[] }>('/api/specialists');
    return data.specialists;
  },

  async createSpecialist(input: {
    slug?: string;
    name: string;
    description?: string;
    systemPrompt?: string;
    workspaceId?: string | null;
    accountId: string;
    modelOverride?: string | null;
    permissionMode?: SpecialistPermissionMode;
    useWorktree?: boolean;
    isPrimary?: boolean;
    enabled?: boolean;
  }): Promise<Specialist> {
    const data = await request<{ specialist: Specialist }>('/api/specialists', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.specialist;
  },

  async updateSpecialist(
    id: string,
    patch: {
      name?: string;
      description?: string;
      systemPrompt?: string;
      accountId?: string;
      modelOverride?: string | null;
      permissionMode?: SpecialistPermissionMode;
      useWorktree?: boolean;
      enabled?: boolean;
    }
  ): Promise<Specialist> {
    const data = await request<{ specialist: Specialist }>(
      `/api/specialists/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.specialist;
  },

  deleteSpecialist(id: string): Promise<{ deleted: boolean }> {
    return request<{ deleted: boolean }>(`/api/specialists/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  switchSpecialistAccount(
    workspaceId: string,
    specialistId: string,
    accountId: string,
    reason?: string
  ): Promise<SwitchSpecialistAccountResponse> {
    return request<SwitchSpecialistAccountResponse>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/specialists/${encodeURIComponent(specialistId)}/switch-account`,
      {
        method: 'POST',
        body: JSON.stringify({ accountId, ...(reason ? { reason } : {}) }),
      }
    );
  },

  delegateTask(
    workspaceId: string,
    input: {
      specialistSlug: string;
      prompt: string;
      taskTitle?: string;
      fromSlug?: string;
    }
  ): Promise<DelegateTaskResponse> {
    return request<DelegateTaskResponse>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/delegate`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },
};
