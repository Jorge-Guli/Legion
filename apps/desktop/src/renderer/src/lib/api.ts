import type {
  AccountInfo,
  AgentProfile,
  AgentProvider,
  AgentStatus,
  ChatSession,
  CliCommand,
  CliInfo,
  CliModelOption,
  EndpointPreset,
  Message,
  PermissionMode,
  RouterProviderEntry,
  RouterStatus,
  FreeLlmApiStatus,
  RouterStrategy,
  Workspace,
  WorkspaceMode,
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

export interface ChatResponse {
  userMessage: Message;
  replyMessage: Message;
}

export interface DiscoverModelsResponse {
  models: string[];
  /** Cada modelo con su marca de gratis y si admite herramientas. */
  details?: CliModelOption[];
  error?: string;
}

export interface SessionPatch {
  title?: string;
  accountId?: string | null;
  model?: string | null;
  permissionMode?: PermissionMode;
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

  /** Modelos que se pueden elegir en una sesión con esta cuenta (conexión, pool o CLI). */
  getAccountModels(agentId: string, refresh = false): Promise<{ models: CliModelOption[]; error?: string }> {
    return request(`/api/agents/${encodeURIComponent(agentId)}/models${refresh ? '?refresh=true' : ''}`);
  },

  /** Suma un modelo de una conexión al pool "Modelos gratis" (crea la cuenta del pool la primera vez). */
  addPoolModel(agentId: string, model: string): Promise<{ provider: RouterProviderEntry; poolAccount: AgentProfile }> {
    return request('/api/router/pool', { method: 'POST', body: JSON.stringify({ agentId, model }) });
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

  async setWorkspaceExtraDirs(id: string, extraDirs: string[]): Promise<Workspace> {
    const data = await request<{ workspace: Workspace }>(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ extraDirs }),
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

  // --- Sesiones ---

  async getSessions(workspaceId: string): Promise<ChatSession[]> {
    const data = await request<{ sessions: ChatSession[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/sessions`
    );
    return data.sessions;
  },

  async createSession(workspaceId: string, input: SessionPatch = {}): Promise<ChatSession> {
    const data = await request<{ session: ChatSession }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/sessions`,
      { method: 'POST', body: JSON.stringify(input) }
    );
    return data.session;
  },

  async updateSession(id: string, patch: SessionPatch): Promise<ChatSession> {
    const data = await request<{ session: ChatSession }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return data.session;
  },

  deleteSession(id: string): Promise<{ deleted: boolean }> {
    return request<{ deleted: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async getBusySessions(): Promise<Array<{ sessionId: string; workspaceId: string }>> {
    const data = await request<{ busy: Array<{ sessionId: string; workspaceId: string }> }>('/api/sessions/busy');
    return data.busy;
  },

  async listCommands(sessionId: string): Promise<CliCommand[]> {
    const data = await request<{ commands: CliCommand[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/commands`);
    return data.commands;
  },

  cancelTurn(sessionId: string): Promise<{ cancelled: boolean }> {
    return request(`/api/sessions/${encodeURIComponent(sessionId)}/cancel`, { method: 'POST' });
  },

  answerApproval(messageId: string, approve: boolean, answers?: Record<string, string>): Promise<{ message: Message }> {
    return request(`/api/messages/${encodeURIComponent(messageId)}/approval`, {
      method: 'POST',
      body: JSON.stringify(answers ? { approve, answers } : { approve }),
    });
  },

  async getMessages(sessionId: string): Promise<Message[]> {
    const data = await request<{ messages: Message[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/messages`);
    return data.messages;
  },

  sendMessage(
    sessionId: string,
    input: { message: string; accountId?: string; model?: string | null; permissionMode?: PermissionMode }
  ): Promise<ChatResponse> {
    return request<ChatResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  // --- FreeLLMAPI integrado ---

  async getFreeLlmApiStatus(): Promise<FreeLlmApiStatus | null> {
    const data = await request<{ status: FreeLlmApiStatus | null }>('/api/freellmapi');
    return data.status;
  },

  async restartFreeLlmApi(): Promise<FreeLlmApiStatus> {
    const data = await request<{ status: FreeLlmApiStatus }>('/api/freellmapi/restart', { method: 'POST' });
    return data.status;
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
};
