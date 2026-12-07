import {
  ANTIGRAVITY_FALLBACK_MODELS,
  CLAUDE_DEFAULT_MODELS,
  type AccountInfo,
  type AgentProfile,
  type AgentProvider,
  type ChatSession,
  type CliInfo,
  type CliModelOption,
  type EndpointPreset,
  type Message,
  type RouterStatus,
  type RouterStrategy,
  type Workspace,
  type WsEvent,
} from '@legion/shared';
import { create } from 'zustand';
import { api, type DiscoverModelsResponse, getWsUrl, type SessionPatch } from '../lib/api';

export interface LegionState {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  /** Cuentas conectadas (Claude Code, Antigravity, OpenCode...). */
  agents: AgentProfile[];
  clis: CliInfo[];
  cliModels: Record<string, CliModelOption[]>;
  /** Sesiones del proyecto activo. */
  sessions: ChatSession[];
  /** Sesión elegida por proyecto. */
  activeSessionByWorkspace: Record<string, string>;
  /** Mensajes de la sesión activa. */
  messages: Message[];
  /** Sesiones con un turno en curso, de todos los proyectos: sessionId -> workspaceId. */
  busy: Record<string, string>;
  loading: boolean;
  error: string | null;
  wsConnected: boolean;
  routerStatus: RouterStatus | null;
  accountInfo: Record<string, AccountInfo>;
  accountInfoLoading: Record<string, boolean>;
  accountInfoError: Record<string, string | null>;

  init: () => Promise<void>;
  clearError: () => void;
  selectWorkspace: (id: string) => Promise<void>;
  addWorkspace: (path: string, name?: string) => Promise<void>;
  setWorkspaceExtraDirs: (id: string, dirs: string[]) => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  createSession: () => Promise<void>;
  updateSession: (sessionId: string, patch: SessionPatch) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  send: (sessionId: string, message: string) => Promise<void>;
  addAgent: (input: {
    name: string;
    provider: AgentProvider;
    model?: string;
    configDir?: string | null;
    baseUrl?: string | null;
    apiKey?: string | null;
    endpointPreset?: EndpointPreset | null;
  }) => Promise<void>;
  updateAgent: (
    id: string,
    patch: {
      model?: string;
      name?: string;
      configDir?: string | null;
      baseUrl?: string | null;
      apiKey?: string | null;
      endpointPreset?: EndpointPreset | null;
    }
  ) => Promise<void>;
  deleteAgent: (id: string) => Promise<void>;
  discoverProviderModels: (baseUrl: string, apiKey?: string) => Promise<DiscoverModelsResponse>;
  refreshCliModels: () => Promise<void>;
  loadAccountInfo: (agentId: string, refresh?: boolean) => Promise<void>;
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
}

type SetState = (partial: Partial<LegionState> | ((state: LegionState) => Partial<LegionState>)) => void;

let wsInstance: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((existing) => existing.id === item.id);
  if (idx === -1) return [...list, item];
  const next = list.slice();
  next[idx] = item;
  return next;
}

function appendUnique(existing: Message[], incoming: Message[]): Message[] {
  const known = new Set(existing.map((m) => m.id));
  const additions = incoming.filter((m) => !known.has(m.id));
  return additions.length > 0 ? [...existing, ...additions] : existing;
}

function withBusy(busy: Record<string, string>, session: ChatSession): Record<string, string> {
  if (session.busy === Boolean(busy[session.id])) return busy;
  const next = { ...busy };
  if (session.busy) next[session.id] = session.workspaceId;
  else delete next[session.id];
  return next;
}

/** Sesión activa del proyecto activo (o la primera). */
export function selectActiveSession(state: LegionState): ChatSession | null {
  const wsId = state.activeWorkspaceId;
  if (!wsId) return null;
  const chosen = state.activeSessionByWorkspace[wsId];
  const own = state.sessions.filter((s) => s.workspaceId === wsId);
  return own.find((s) => s.id === chosen) ?? own[0] ?? null;
}

function connectWebSocket(set: SetState, get: () => LegionState): void {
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
    // Al reconectar, resincronizar lo que pudo cambiar mientras estábamos desconectados.
    void api
      .getBusySessions()
      .then((list) => set({ busy: Object.fromEntries(list.map((b) => [b.sessionId, b.workspaceId])) }))
      .catch(() => {});
    const active = selectActiveSession(get());
    if (active) {
      void api
        .getMessages(active.id)
        .then((messages) => {
          if (selectActiveSession(get())?.id === active.id) set((s) => ({ messages: appendUnique(s.messages, messages) }));
        })
        .catch(() => {});
    }
  };

  ws.onclose = () => {
    if (wsInstance === ws) wsInstance = null;
    set({ wsConnected: false });
    if (!reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectWebSocket(set, get);
      }, 2500);
    }
  };

  ws.onerror = () => {
    // onclose se encarga de reconectar
  };

  ws.onmessage = (evt) => {
    let event: WsEvent;
    try {
      event = JSON.parse(String(evt.data)) as WsEvent;
    } catch {
      return;
    }

    switch (event.type) {
      case 'agent:status':
      case 'agent:rate_limited':
        set((state) => ({ agents: upsertById(state.agents, event.agent) }));
        break;

      case 'message:created':
        if (selectActiveSession(get())?.id === event.message.sessionId) {
          set((state) => ({ messages: appendUnique(state.messages, [event.message]) }));
        }
        break;

      case 'message:updated':
        set((state) => ({
          messages: state.messages.map((m) => (m.id === event.message.id ? event.message : m)),
        }));
        break;

      case 'session:updated': {
        const session = event.session;
        set((state) => ({
          busy: withBusy(state.busy, session),
          sessions: session.workspaceId === state.activeWorkspaceId ? upsertById(state.sessions, session) : state.sessions,
        }));
        break;
      }

      case 'session:deleted':
        set((state) => {
          const busy = { ...state.busy };
          delete busy[event.sessionId];
          return { busy, sessions: state.sessions.filter((s) => s.id !== event.sessionId) };
        });
        break;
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
  sessions: [],
  activeSessionByWorkspace: {},
  messages: [],
  busy: {},
  loading: false,
  error: null,
  wsConnected: false,
  routerStatus: null,
  accountInfo: {},
  accountInfoLoading: {},
  accountInfoError: {},

  clearError: () => set({ error: null }),

  init: async () => {
    set({ loading: true, error: null });
    connectWebSocket(set, get);
    try {
      const [workspaces, agents, clis, routerStatus, busyList] = await Promise.all([
        api.getWorkspaces(),
        api.getAgents(),
        api.getClis(),
        api.getRouterStatus().catch(() => null),
        api.getBusySessions().catch(() => []),
      ]);
      set({
        workspaces,
        agents,
        clis,
        routerStatus,
        busy: Object.fromEntries(busyList.map((b) => [b.sessionId, b.workspaceId])),
      });
      void api
        .getCliModels(false)
        .then((cliModels) => set({ cliModels }))
        .catch(() => {});

      const current = get().activeWorkspaceId;
      const nextId = current && workspaces.some((w) => w.id === current) ? current : (workspaces[0]?.id ?? null);
      if (nextId) await get().selectWorkspace(nextId);
      else set({ loading: false });
    } catch (err) {
      set({ loading: false, error: errorText(err) });
    }
  },

  selectWorkspace: async (id) => {
    // Vaciar enseguida: nunca mostrar ni enviar a sesiones del proyecto anterior mientras carga.
    set({ activeWorkspaceId: id, sessions: [], messages: [], loading: true, error: null });
    try {
      const sessions = await api.getSessions(id);
      if (get().activeWorkspaceId !== id) return;
      set((state) => ({
        sessions,
        busy: sessions.reduce(withBusy, state.busy),
      }));
      const active = selectActiveSession(get());
      const messages = active ? await api.getMessages(active.id) : [];
      if (get().activeWorkspaceId === id && selectActiveSession(get())?.id === active?.id) {
        set({ messages, loading: false });
      }
    } catch (err) {
      set({ loading: false, error: errorText(err) });
    }
  },

  setWorkspaceExtraDirs: async (id, dirs) => {
    try {
      const workspace = await api.setWorkspaceExtraDirs(id, dirs);
      set((state) => ({ workspaces: upsertById(state.workspaces, workspace) }));
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  addWorkspace: async (path, name) => {
    set({ loading: true, error: null });
    try {
      const workspace = await api.createWorkspace({ path, name });
      set((state) => ({ workspaces: upsertById(state.workspaces, workspace) }));
      await get().selectWorkspace(workspace.id);
    } catch (err) {
      set({ loading: false, error: errorText(err) });
      throw err;
    }
  },

  selectSession: async (sessionId) => {
    const wsId = get().activeWorkspaceId;
    if (!wsId) return;
    set((state) => ({
      activeSessionByWorkspace: { ...state.activeSessionByWorkspace, [wsId]: sessionId },
      messages: [],
    }));
    try {
      const messages = await api.getMessages(sessionId);
      if (selectActiveSession(get())?.id === sessionId) set({ messages });
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  createSession: async () => {
    const wsId = get().activeWorkspaceId;
    if (!wsId) return;
    // La sesión nueva arranca con la misma cuenta/modelo que la actual.
    const current = selectActiveSession(get());
    try {
      const session = await api.createSession(wsId, {
        accountId: current?.accountId ?? null,
        model: current?.model ?? null,
        permissionMode: current?.permissionMode,
      });
      if (get().activeWorkspaceId !== wsId) return;
      set((state) => ({
        sessions: upsertById(state.sessions, session),
        activeSessionByWorkspace: { ...state.activeSessionByWorkspace, [wsId]: session.id },
        messages: [],
      }));
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  updateSession: async (sessionId, patch) => {
    try {
      const session = await api.updateSession(sessionId, patch);
      set((state) => ({
        sessions: session.workspaceId === state.activeWorkspaceId ? upsertById(state.sessions, session) : state.sessions,
      }));
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  deleteSession: async (sessionId) => {
    try {
      await api.deleteSession(sessionId);
      set((state) => ({ sessions: state.sessions.filter((s) => s.id !== sessionId) }));
      const active = selectActiveSession(get());
      if (active) await get().selectSession(active.id);
      else set({ messages: [] });
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  send: async (sessionId, message) => {
    set({ error: null });
    try {
      const { userMessage, replyMessage } = await api.sendMessage(sessionId, { message });
      if (selectActiveSession(get())?.id === sessionId) {
        set((state) => ({ messages: appendUnique(state.messages, [userMessage, replyMessage]) }));
      }
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  addAgent: async (input) => {
    set({ error: null });
    try {
      const agent = await api.createAgent(input);
      set((state) => ({ agents: upsertById(state.agents, agent) }));
    } catch (err) {
      set({ error: errorText(err) });
      throw err;
    }
  },

  updateAgent: async (id, patch) => {
    set({ error: null });
    try {
      const agent = await api.updateAgent(id, patch);
      set((state) => ({ agents: upsertById(state.agents, agent) }));
    } catch (err) {
      set({ error: errorText(err) });
      throw err;
    }
  },

  deleteAgent: async (id) => {
    set({ error: null });
    try {
      await api.deleteAgent(id);
      set((state) => ({
        agents: state.agents.filter((a) => a.id !== id),
        sessions: state.sessions.map((s) => (s.accountId === id ? { ...s, accountId: null } : s)),
      }));
    } catch (err) {
      set({ error: errorText(err) });
      throw err;
    }
  },

  discoverProviderModels: async (baseUrl, apiKey) => {
    set({ error: null });
    try {
      return await api.discoverProviderModels(baseUrl, apiKey);
    } catch (err) {
      const msg = errorText(err);
      set({ error: msg });
      return { models: [], error: msg };
    }
  },

  refreshCliModels: async () => {
    try {
      const cliModels = await api.getCliModels(true);
      set({ cliModels });
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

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
      set((s) => ({ accountInfoError: { ...s.accountInfoError, [agentId]: errorText(err) } }));
    } finally {
      set((s) => ({ accountInfoLoading: { ...s.accountInfoLoading, [agentId]: false } }));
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
}));
