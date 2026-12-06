import {
  ANTIGRAVITY_FALLBACK_MODELS,
  CLAUDE_DEFAULT_MODELS,
  type AccountInfo,
  type AgentProfile,
  type AgentProvider,
  type AgentRole,
  type BoardMessage,
  type CliInfo,
  type CliModelOption,
  type EndpointPreset,
  FileLock,
  Message,
  RouterStatus,
  RouterStrategy,
  Specialist,
  SpecialistPermissionMode,
  Swarm,
  SwarmChannel,
  SwarmMember,
  SwarmMemberRole,
  SwarmWorkspaceMode,
  Thread,
  Task,
  Workspace,
  WorktreeDiff,
  WsEvent,
} from '@legion/shared';
import { create } from 'zustand';
import { api, type DiscoverModelsResponse, getWsUrl } from '../lib/api';

export interface LegionState {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  agents: AgentProfile[];
  clis: CliInfo[];
  cliModels: Record<string, CliModelOption[]>;
  messages: Message[];
  tasks: Task[];
  locks: FileLock[];
  diffs: WorktreeDiff[];
  loading: boolean;
  sending: boolean;
  /** Agente elegido por proyecto (id). */
  selectedAgentByWorkspace: Record<string, string>;
  /** Hilos del proyecto activo. */
  threads: Thread[];
  /** Hilo elegido por proyecto (id). */
  activeThreadByWorkspace: Record<string, string>;
  /** Turnos en curso: clave `${workspaceId}:${agentId}`. Permite varios agentes y proyectos a la vez. */
  sendingKeys: Record<string, boolean>;
  error: string | null;
  wsConnected: boolean;
  swarms: Swarm[];
  activeSwarmId: string | null;
  swarmChannels: SwarmChannel[];
  swarmMembers: SwarmMember[];
  boardMessages: BoardMessage[];
  swarmLoading: boolean;
  routerStatus: RouterStatus | null;
  specialists: Specialist[];
  accountInfo: Record<string, AccountInfo>;
  accountInfoLoading: Record<string, boolean>;
  accountInfoError: Record<string, string | null>;
  loadAccountInfo: (agentId: string, refresh?: boolean) => Promise<void>;
  init: () => Promise<void>;
  selectWorkspace: (id: string) => Promise<void>;
  addWorkspace: (path: string, name?: string) => Promise<void>;
  addAgent: (input: {
    name: string;
    provider: AgentProvider;
    model?: string;
    configDir?: string | null;
    baseUrl?: string | null;
    apiKey?: string | null;
    endpointPreset?: EndpointPreset | null;
    role?: AgentRole;
  }) => Promise<void>;
  updateAgent: (
    id: string,
    patch: {
      model?: string;
      role?: AgentRole;
      name?: string;
      baseUrl?: string | null;
      apiKey?: string | null;
      endpointPreset?: EndpointPreset | null;
    }
  ) => Promise<void>;
  deleteAgent: (id: string) => Promise<void>;
  discoverProviderModels: (baseUrl: string, apiKey?: string) => Promise<DiscoverModelsResponse>;
  sendChat: (message: string, agentId?: string, threadId?: string) => Promise<void>;
  selectThread: (workspaceId: string, threadId: string) => void;
  createThread: (title: string) => Promise<void>;
  renameThread: (threadId: string, title: string) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  selectAgent: (workspaceId: string, agentId: string) => void;
  handoffArchitect: (toAgentId: string, reason?: string) => Promise<void>;
  dispatchDev: (agentId: string, prompt: string, taskTitle?: string) => Promise<void>;
  mergeDev: (agentId: string) => Promise<{ merged: boolean; message: string }>;
  refreshDiffs: () => Promise<void>;
  clearError: () => void;
  loadSwarms: (workspaceId?: string) => Promise<void>;
  selectSwarm: (swarmId: string) => Promise<void>;
  createSwarm: (title: string, maxTurns?: number) => Promise<void>;
  addSwarmMember: (input: {
    name: string;
    agentId: string;
    role?: SwarmMemberRole;
    brief: string;
    workspaceMode?: SwarmWorkspaceMode;
    channels?: string[];
    modelOverride?: string | null;
  }) => Promise<void>;
  switchSwarmMemberAccount: (
    memberName: string,
    newAgentId: string,
    reason?: string
  ) => Promise<void>;
  killSwarmMember: (memberName: string) => Promise<void>;
  postBoardMessage: (text: string, channel?: string) => Promise<void>;
  createSwarmChannel: (name: string, topic?: string) => Promise<void>;
  pauseSwarm: () => Promise<void>;
  resumeSwarm: () => Promise<void>;
  checkSwarmStall: () => Promise<void>;
  loadRouterStatus: () => Promise<void>;
  addRouterProvider: (input: {
    name: string;
    preset: EndpointPreset;
    baseUrl: string;
    model: string;
    apiKey?: string | null;
    enabled?: boolean;
    priority?: number;
  }) => Promise<void>;
  updateRouterProvider: (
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
  ) => Promise<void>;
  deleteRouterProvider: (id: string) => Promise<void>;
  setRouterStrategy: (strategy: RouterStrategy) => Promise<void>;
  resetRouterCooldown: (id: string) => Promise<void>;
  loadSpecialists: () => Promise<void>;
  createSpecialist: (input: {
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
  }) => Promise<void>;
  updateSpecialist: (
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
  ) => Promise<void>;
  deleteSpecialist: (id: string) => Promise<void>;
  switchSpecialistAccount: (
    specialistId: string,
    accountId: string,
    reason?: string
  ) => Promise<void>;
  delegateTask: (
    specialistSlug: string,
    prompt: string,
    taskTitle?: string
  ) => Promise<void>;
  refreshCliModels: () => Promise<void>;
}

let wsInstance: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((existing) => existing.id === item.id);
  if (idx === -1) return [...list, item];
  const next = list.slice();
  next[idx] = item;
  return next;
}

function appendUniqueMessages(existing: Message[], incoming: Message[]): Message[] {
  const knownIds = new Set(existing.map((m) => m.id));
  const additions = incoming.filter((m) => !knownIds.has(m.id));
  return additions.length > 0 ? [...existing, ...additions] : existing;
}

function appendUniqueBoardMessages(
  existing: BoardMessage[],
  incoming: BoardMessage[]
): BoardMessage[] {
  const knownIds = new Set(existing.map((m) => m.id));
  const additions = incoming.filter((m) => !knownIds.has(m.id));
  if (additions.length === 0) return existing;
  return [...existing, ...additions].sort((a, b) => a.seq - b.seq);
}

function connectWebSocket(
  set: (partial: Partial<LegionState> | ((state: LegionState) => Partial<LegionState>)) => void,
  get: () => LegionState
): void {
  if (wsInstance && (wsInstance.readyState === WebSocket.OPEN || wsInstance.readyState === WebSocket.CONNECTING)) {
    return;
  }

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  const ws = new WebSocket(getWsUrl());
  wsInstance = ws;

  ws.onopen = () => {
    set({ wsConnected: true });
  };

  ws.onclose = () => {
    if (wsInstance === ws) {
      wsInstance = null;
    }
    set({ wsConnected: false });
    if (!reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectWebSocket(set, get);
      }, 2500);
    }
  };

  ws.onerror = () => {
    // onclose handles reconnection
  };

  ws.onmessage = (evt) => {
    let event: WsEvent;
    try {
      event = JSON.parse(String(evt.data)) as WsEvent;
    } catch {
      return;
    }

    const activeWorkspaceId = get().activeWorkspaceId;

    switch (event.type) {
      case 'agent:status':
      case 'agent:rate_limited': {
        set((state) => ({
          agents: upsertById(state.agents, event.agent),
        }));
        break;
      }

      case 'message:created': {
        if (event.message.workspaceId === activeWorkspaceId) {
          set((state) => ({
            messages: appendUniqueMessages(state.messages, [event.message]),
          }));
        }
        break;
      }

      case 'handoff:completed': {
        set((state) => ({
          agents: state.agents.map((agent) => {
            if (agent.id === event.packet.fromAgentId && agent.id !== event.packet.toAgentId) {
              return { ...agent, role: 'idle' };
            }
            if (agent.id === event.packet.toAgentId) {
              return { ...agent, role: 'architect', status: 'ready', lastError: null };
            }
            return agent;
          }),
          messages:
            event.message.workspaceId === activeWorkspaceId
              ? appendUniqueMessages(state.messages, [event.message])
              : state.messages,
        }));
        void api
          .getAgents()
          .then((agents) => set({ agents }))
          .catch(() => {});
        break;
      }

      case 'task:updated': {
        if (event.task.workspaceId === activeWorkspaceId) {
          set((state) => ({
            tasks: upsertById(state.tasks, event.task),
          }));
        }
        break;
      }

      case 'lock:updated': {
        if (event.workspaceId === activeWorkspaceId) {
          set({ locks: event.locks });
        }
        break;
      }

      case 'diff:updated': {
        if (event.workspaceId === activeWorkspaceId) {
          void get().refreshDiffs();
        }
        break;
      }

      case 'swarm:updated': {
        if (event.swarm.workspaceId === activeWorkspaceId) {
          set((state) => ({
            swarms: upsertById(state.swarms, event.swarm),
          }));
        }
        break;
      }

      case 'swarm:member_updated': {
        if (event.member.swarmId === get().activeSwarmId) {
          set((state) => ({
            swarmMembers: upsertById(state.swarmMembers, event.member),
          }));
        }
        break;
      }

      case 'swarm:board_message': {
        if (event.message.swarmId === get().activeSwarmId) {
          set((state) => ({
            boardMessages: appendUniqueBoardMessages(state.boardMessages, [event.message]),
          }));
        }
        break;
      }

      case 'swarm:channel_created': {
        if (event.channel.swarmId === get().activeSwarmId) {
          set((state) => ({
            swarmChannels: upsertById(state.swarmChannels, event.channel),
          }));
        }
        break;
      }

      case 'specialist:updated': {
        set((state) => ({
          specialists: upsertById(state.specialists, event.specialist),
        }));
        break;
      }

      case 'specialist:deleted': {
        set((state) => ({
          specialists: state.specialists.filter((s) => s.id !== event.specialistId),
        }));
        break;
      }
    }
  };
}

export const useLegionStore = create<LegionState>((set, get) => ({
  workspaces: [],
  activeWorkspaceId: null,
  agents: [],
  clis: [],
  cliModels: {
    antigravity: ANTIGRAVITY_FALLBACK_MODELS,
    claude: CLAUDE_DEFAULT_MODELS,
    opencode: [{ id: 'auto', label: 'Auto (Free Pool / Failover)' }],
  },
  messages: [],
  tasks: [],
  locks: [],
  diffs: [],
  loading: false,
  sending: false,
  selectedAgentByWorkspace: {},
  threads: [],
  activeThreadByWorkspace: {},
  sendingKeys: {},
  error: null,
  wsConnected: false,
  swarms: [],
  activeSwarmId: null,
  swarmChannels: [],
  swarmMembers: [],
  boardMessages: [],
  swarmLoading: false,
  routerStatus: null,
  accountInfo: {},
  accountInfoLoading: {},
  accountInfoError: {},

  loadAccountInfo: async (agentId, refresh = false) => {
    if (get().accountInfoLoading[agentId]) return;
    set((s) => ({ accountInfoLoading: { ...s.accountInfoLoading, [agentId]: true } }));
    try {
      const info = await api.getAccountInfo(agentId, refresh);
      set((s) => ({
        accountInfo: { ...s.accountInfo, [agentId]: info },
        accountInfoError: { ...s.accountInfoError, [agentId]: null },
      }));
    } catch (err) {
      // Información opcional: un fallo no debe romper la UI
      set((s) => ({
        accountInfoError: {
          ...s.accountInfoError,
          [agentId]: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      set((s) => ({ accountInfoLoading: { ...s.accountInfoLoading, [agentId]: false } }));
    }
  },
  specialists: [],

  clearError: () => set({ error: null }),

  init: async () => {
    set({ loading: true, error: null });
    connectWebSocket(set, get);

    try {
      const [workspaces, agents, clis, routerStatus, specialists] = await Promise.all([
        api.getWorkspaces(),
        api.getAgents(),
        api.getClis(),
        api.getRouterStatus().catch(() => null),
        api.getSpecialists().catch(() => [] as Specialist[]),
      ]);

      const currentActive = get().activeWorkspaceId;
      const nextActiveId =
        currentActive && workspaces.some((w) => w.id === currentActive)
          ? currentActive
          : (workspaces[0]?.id ?? null);

      set({ workspaces, agents, clis, routerStatus, specialists, activeWorkspaceId: nextActiveId });

      // Fetch live CLI models (e.g. `agy models`) asynchronously so initial render never stalls
      void api
        .getCliModels(false)
        .then((cliModels) => {
          set({ cliModels });
        })
        .catch(() => {});

      if (nextActiveId) {
        await get().selectWorkspace(nextActiveId);
      } else {
        set({
          messages: [],
          tasks: [],
          locks: [],
          diffs: [],
          swarms: [],
          activeSwarmId: null,
          swarmChannels: [],
          swarmMembers: [],
          boardMessages: [],
          loading: false,
        });
      }
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectWorkspace: async (id: string) => {
    set({ activeWorkspaceId: id, loading: true, error: null });
    try {
      const [messages, threads, tasks, locks, diffs] = await Promise.all([
        api.getMessages(id),
        api.getThreads(id),
        api.getTasks(id),
        api.getLocks(id),
        api.getDiffs(id),
      ]);
      if (get().activeWorkspaceId === id) {
        set({ messages, threads, tasks, locks, diffs, loading: false });
      }
      await get().loadSwarms(id);
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  addWorkspace: async (path: string, name?: string) => {
    set({ loading: true, error: null });
    try {
      const workspace = await api.createWorkspace({ path, name });
      set((state) => ({
        workspaces: upsertById(state.workspaces, workspace),
      }));
      await get().selectWorkspace(workspace.id);
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  },

  addAgent: async (input) => {
    set({ error: null });
    try {
      const agent = await api.createAgent(input);
      set((state) => ({
        agents: upsertById(state.agents, agent),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  updateAgent: async (id, patch) => {
    set({ error: null });
    try {
      const agent = await api.updateAgent(id, patch);
      set((state) => ({
        agents: upsertById(state.agents, agent),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  deleteAgent: async (id) => {
    set({ error: null });
    try {
      await api.deleteAgent(id);
      set((state) => ({ agents: state.agents.filter((a) => a.id !== id) }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  discoverProviderModels: async (baseUrl, apiKey) => {
    set({ error: null });
    try {
      return await api.discoverProviderModels(baseUrl, apiKey);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ error: msg });
      return { models: [], error: msg };
    }
  },

  selectAgent: (workspaceId, agentId) => {
    set((state) => ({
      selectedAgentByWorkspace: { ...state.selectedAgentByWorkspace, [workspaceId]: agentId },
    }));
  },

  selectThread: (workspaceId, threadId) => {
    set((state) => ({
      activeThreadByWorkspace: { ...state.activeThreadByWorkspace, [workspaceId]: threadId },
    }));
  },

  createThread: async (title) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) return;
    try {
      const thread = await api.createThread(workspaceId, title);
      set((state) => ({
        threads: [...state.threads, thread],
        activeThreadByWorkspace: { ...state.activeThreadByWorkspace, [workspaceId]: thread.id },
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  renameThread: async (threadId, title) => {
    try {
      const thread = await api.renameThread(threadId, title);
      set((state) => ({ threads: state.threads.map((t) => (t.id === thread.id ? thread : t)) }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  deleteThread: async (threadId) => {
    try {
      await api.deleteThread(threadId);
      set((state) => ({
        threads: state.threads.filter((t) => t.id !== threadId),
        messages: state.messages.filter((m) => m.threadId !== threadId),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  sendChat: async (message, agentId, threadId) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) {
      set({ error: 'Seleccioná o agregá un proyecto primero.' });
      return;
    }

    const key = `${threadId ?? workspaceId}:${agentId ?? 'default'}`;
    set((state) => ({ sendingKeys: { ...state.sendingKeys, [key]: true }, error: null }));
    try {
      const { userMessage, replyMessage } = await api.sendChat(workspaceId, message, agentId, threadId);
      if (get().activeWorkspaceId === workspaceId) {
        set((state) => ({
          messages: appendUniqueMessages(state.messages, [userMessage, replyMessage]),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set((state) => {
        const next = { ...state.sendingKeys };
        delete next[key];
        return { sendingKeys: next };
      });
    }
  },

  handoffArchitect: async (toAgentId: string, reason?: string) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) {
      set({ error: 'Seleccioná un workspace antes de relevar al Arquitecto.' });
      return;
    }

    set({ error: null });
    try {
      const { message } = await api.handoffArchitect(workspaceId, { toAgentId, reason });
      const agents = await api.getAgents();
      set((state) => ({
        agents,
        messages:
          state.activeWorkspaceId === workspaceId
            ? appendUniqueMessages(state.messages, [message])
            : state.messages,
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  dispatchDev: async (agentId: string, prompt: string, taskTitle?: string) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) {
      set({ error: 'Seleccioná un workspace antes de despachar una tarea.' });
      return;
    }

    set({ sending: true, error: null });
    try {
      const { message } = await api.dispatchDev(workspaceId, { agentId, prompt, taskTitle });
      const [tasks, diffs] = await Promise.all([
        api.getTasks(workspaceId),
        api.getDiffs(workspaceId),
      ]);
      if (get().activeWorkspaceId === workspaceId) {
        set((state) => ({
          messages: appendUniqueMessages(state.messages, [message]),
          tasks,
          diffs,
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      set({ sending: false });
    }
  },

  mergeDev: async (agentId: string) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) {
      const msg = 'No hay un workspace activo.';
      set({ error: msg });
      return { merged: false, message: msg };
    }

    set({ error: null });
    try {
      const res = await api.mergeWorktree(workspaceId, agentId);
      await get().refreshDiffs();
      if (!res.merged) {
        set({ error: res.message });
      }
      return { merged: res.merged, message: res.message };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ error: msg });
      return { merged: false, message: msg };
    }
  },

  refreshDiffs: async () => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) return;
    try {
      const diffs = await api.getDiffs(workspaceId);
      if (get().activeWorkspaceId === workspaceId) {
        set({ diffs });
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  loadSwarms: async (workspaceId?: string) => {
    const targetWorkspaceId = workspaceId ?? get().activeWorkspaceId;
    if (!targetWorkspaceId) {
      set({
        swarms: [],
        activeSwarmId: null,
        swarmChannels: [],
        swarmMembers: [],
        boardMessages: [],
      });
      return;
    }

    set({ swarmLoading: true });
    try {
      const swarms = await api.getSwarms(targetWorkspaceId);
      if (get().activeWorkspaceId !== targetWorkspaceId) return;

      const currentSwarmId = get().activeSwarmId;
      const nextSwarmId =
        currentSwarmId && swarms.some((s) => s.id === currentSwarmId)
          ? currentSwarmId
          : (swarms[0]?.id ?? null);

      set({ swarms, activeSwarmId: nextSwarmId });

      if (nextSwarmId) {
        await get().selectSwarm(nextSwarmId);
      } else {
        set({
          swarmChannels: [],
          swarmMembers: [],
          boardMessages: [],
          swarmLoading: false,
        });
      }
    } catch (err) {
      set({
        swarmLoading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectSwarm: async (swarmId: string) => {
    set({ activeSwarmId: swarmId, swarmLoading: true, error: null });
    try {
      const detail = await api.getSwarmDetail(swarmId);
      if (get().activeSwarmId === swarmId) {
        set((state) => ({
          swarms: upsertById(state.swarms, detail.swarm),
          swarmChannels: detail.channels,
          swarmMembers: detail.members,
          boardMessages: detail.messages,
          swarmLoading: false,
        }));
      }
    } catch (err) {
      set({
        swarmLoading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  createSwarm: async (title: string, maxTurns?: number) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) {
      set({ error: 'Seleccioná o agregá un workspace primero.' });
      return;
    }

    set({ swarmLoading: true, error: null });
    try {
      const swarm = await api.createSwarm(workspaceId, { title, maxTurns });
      set((state) => ({
        swarms: upsertById(state.swarms, swarm),
      }));
      await get().selectSwarm(swarm.id);
    } catch (err) {
      set({
        swarmLoading: false,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  },

  addSwarmMember: async (input) => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) {
      set({ error: 'Seleccioná o creá un Swarm primero.' });
      return;
    }

    set({ error: null });
    try {
      const member = await api.addSwarmMember(swarmId, input);
      if (get().activeSwarmId === swarmId) {
        set((state) => ({
          swarmMembers: upsertById(state.swarmMembers, member),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  switchSwarmMemberAccount: async (memberName: string, newAgentId: string, reason?: string) => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) {
      set({ error: 'No hay un Swarm activo.' });
      return;
    }

    set({ error: null });
    try {
      const member = await api.switchSwarmMemberAccount(swarmId, memberName, {
        newAgentId,
        reason,
      });
      if (get().activeSwarmId === swarmId) {
        set((state) => ({
          swarmMembers: upsertById(state.swarmMembers, member),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  killSwarmMember: async (memberName: string) => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) {
      set({ error: 'No hay un Swarm activo.' });
      return;
    }

    set({ error: null });
    try {
      const member = await api.killSwarmMember(swarmId, memberName);
      if (get().activeSwarmId === swarmId) {
        set((state) => ({
          swarmMembers: upsertById(state.swarmMembers, member),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  postBoardMessage: async (text: string, channel?: string) => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) {
      set({ error: 'Seleccioná o creá un Swarm primero.' });
      return;
    }

    set({ error: null });
    try {
      const message = await api.postBoardMessage(swarmId, { text, channel });
      if (get().activeSwarmId === swarmId) {
        set((state) => ({
          boardMessages: appendUniqueBoardMessages(state.boardMessages, [message]),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  createSwarmChannel: async (name: string, topic?: string) => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) {
      set({ error: 'No hay un Swarm activo.' });
      return;
    }

    set({ error: null });
    try {
      const channel = await api.createSwarmChannel(swarmId, { name, topic });
      if (get().activeSwarmId === swarmId) {
        set((state) => ({
          swarmChannels: upsertById(state.swarmChannels, channel),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  pauseSwarm: async () => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) return;

    set({ error: null });
    try {
      const swarm = await api.pauseSwarm(swarmId);
      set((state) => ({
        swarms: upsertById(state.swarms, swarm),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  resumeSwarm: async () => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) return;

    set({ error: null });
    try {
      const swarm = await api.resumeSwarm(swarmId);
      set((state) => ({
        swarms: upsertById(state.swarms, swarm),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  checkSwarmStall: async () => {
    const swarmId = get().activeSwarmId;
    if (!swarmId) return;

    set({ error: null });
    try {
      const { message } = await api.checkSwarmStall(swarmId);
      if (message && get().activeSwarmId === swarmId) {
        set((state) => ({
          boardMessages: appendUniqueBoardMessages(state.boardMessages, [message]),
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  loadRouterStatus: async () => {
    try {
      const routerStatus = await api.getRouterStatus();
      set({ routerStatus });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  addRouterProvider: async (input) => {
    set({ error: null });
    try {
      await api.addRouterProvider(input);
      const routerStatus = await api.getRouterStatus();
      set({ routerStatus });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  updateRouterProvider: async (id, patch) => {
    set({ error: null });
    try {
      await api.updateRouterProvider(id, patch);
      const routerStatus = await api.getRouterStatus();
      set({ routerStatus });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  deleteRouterProvider: async (id) => {
    set({ error: null });
    try {
      await api.deleteRouterProvider(id);
      const routerStatus = await api.getRouterStatus();
      set({ routerStatus });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  setRouterStrategy: async (strategy) => {
    set({ error: null });
    try {
      const routerStatus = await api.setRouterStrategy(strategy);
      set({ routerStatus });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  resetRouterCooldown: async (id) => {
    set({ error: null });
    try {
      await api.resetRouterCooldown(id);
      const routerStatus = await api.getRouterStatus();
      set({ routerStatus });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  loadSpecialists: async () => {
    try {
      const specialists = await api.getSpecialists();
      set({ specialists });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  createSpecialist: async (input) => {
    set({ error: null });
    try {
      const specialist = await api.createSpecialist(input);
      set((state) => ({
        specialists: upsertById(state.specialists, specialist),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  updateSpecialist: async (id, patch) => {
    set({ error: null });
    try {
      const specialist = await api.updateSpecialist(id, patch);
      set((state) => ({
        specialists: upsertById(state.specialists, specialist),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  deleteSpecialist: async (id) => {
    set({ error: null });
    try {
      await api.deleteSpecialist(id);
      set((state) => ({
        specialists: state.specialists.filter((s) => s.id !== id),
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  switchSpecialistAccount: async (specialistId, accountId, reason) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) {
      await get().updateSpecialist(specialistId, { accountId });
      return;
    }

    set({ error: null });
    try {
      const { specialist, message } = await api.switchSpecialistAccount(
        workspaceId,
        specialistId,
        accountId,
        reason
      );
      set((state) => ({
        specialists: upsertById(state.specialists, specialist),
        messages:
          state.activeWorkspaceId === workspaceId
            ? appendUniqueMessages(state.messages, [message])
            : state.messages,
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  delegateTask: async (specialistSlug, prompt, taskTitle) => {
    const workspaceId = get().activeWorkspaceId;
    if (!workspaceId) {
      set({ error: 'Seleccioná un workspace antes de delegar una tarea.' });
      return;
    }

    set({ sending: true, error: null });
    try {
      const { message } = await api.delegateTask(workspaceId, {
        specialistSlug,
        prompt,
        taskTitle,
      });
      const [tasks, diffs] = await Promise.all([
        api.getTasks(workspaceId),
        api.getDiffs(workspaceId),
      ]);
      if (get().activeWorkspaceId === workspaceId) {
        set((state) => ({
          messages: appendUniqueMessages(state.messages, [message]),
          tasks,
          diffs,
        }));
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      set({ sending: false });
    }
  },

  refreshCliModels: async () => {
    try {
      const cliModels = await api.getCliModels(true);
      set({ cliModels });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
