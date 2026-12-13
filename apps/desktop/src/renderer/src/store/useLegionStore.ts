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
  type Workspace,
  type WsEvent,
} from '@legion/shared';
import { isChatsWorkspace } from '@legion/shared';
import { create } from 'zustand';
import { api, type DiscoverModelsResponse, getWsUrl, type SessionPatch } from '../lib/api';
export type SettingsSection = 'accounts' | 'freellmapi' | 'skills';

export interface LegionState {
  /** Pantalla de trabajo o de Configuración (misma ventana). */
  view: 'work' | 'settings';
  settingsSection: SettingsSection;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  toggleFavorite: (id: string) => Promise<void>;
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  /** Cuentas conectadas (Claude Code, Antigravity, OpenCode...). */
  agents: AgentProfile[];
  clis: CliInfo[];
  cliModels: Record<string, CliModelOption[]>;
  /** Sesiones de todos los proyectos (incluido Chats). */
  sessions: ChatSession[];
  /** Proyectos desplegados en el panel izquierdo. */
  expandedWorkspaces: Record<string, boolean>;
  toggleWorkspaceExpanded: (id: string) => void;
  /** Sesión elegida por proyecto. */
  activeSessionByWorkspace: Record<string, string>;
  /** Mensajes de la sesión activa. */
  messages: Message[];
  /** Sesiones con un turno en curso, de todos los proyectos: sessionId -> workspaceId. */
  busy: Record<string, string>;
  loading: boolean;
  error: string | null;
  wsConnected: boolean;

  accountInfo: Record<string, AccountInfo>;
  accountInfoLoading: Record<string, boolean>;
  accountInfoError: Record<string, string | null>;

  init: () => Promise<void>;
  clearError: () => void;
  selectWorkspace: (id: string) => Promise<void>;
  addWorkspace: (path: string, name?: string) => Promise<void>;
  setWorkspaceExtraDirs: (id: string, dirs: string[]) => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  /** Crea una sesión en el proyecto dado (por defecto el activo) y la abre. */
  createSession: (workspaceId?: string) => Promise<void>;
  updateSession: (sessionId: string, patch: SessionPatch) => Promise<void>;
  moveSession: (sessionId: string, workspaceId: string) => Promise<void>;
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

/** Sesión activa del proyecto activo (o la más reciente). */
export function selectActiveSession(state: LegionState): ChatSession | null {
  const wsId = state.activeWorkspaceId;
  if (!wsId) return null;
  const chosen = state.activeSessionByWorkspace[wsId];
  const own = state.sessions.filter((s) => s.workspaceId === wsId);
  return own.find((s) => s.id === chosen) ?? latest(own);
}

function latest(sessions: ChatSession[]): ChatSession | null {
  return sessions.reduce<ChatSession | null>((best, s) => (!best || s.updatedAt > best.updatedAt ? s : best), null);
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
          sessions: upsertById(state.sessions, session),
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

/** Turno de carga del chat: solo la última carga pedida puede apagar `loading`. */
let loadSeq = 0;

export const useLegionStore = create<LegionState>((set, get) => ({
  view: 'work',
  settingsSection: 'accounts',
  openSettings: (section) => set((state) => ({ view: 'settings', settingsSection: section ?? state.settingsSection })),
  closeSettings: () => set({ view: 'work' }),
  toggleFavorite: async (id) => {
    const agent = get().agents.find((a) => a.id === id);
    if (!agent) return;
    set({ error: null });
    try {
      const updated = await api.updateAgent(id, { favorite: !agent.favorite });
      set((state) => ({ agents: upsertById(state.agents, updated) }));
    } catch (err) {
      set({ error: errorText(err) });
    }
  },
  workspaces: [],
  activeWorkspaceId: null,
  agents: [],
  clis: [],
  cliModels: {
    antigravity: ANTIGRAVITY_FALLBACK_MODELS,
    claude: CLAUDE_DEFAULT_MODELS,
    opencode: [{ id: 'auto', label: 'Auto (Free Pool / Failover)' }],
    qwen: [{ id: 'auto', label: 'Auto' }],
  },
  sessions: [],
  expandedWorkspaces: {},
  toggleWorkspaceExpanded: (id) =>
    set((state) => ({ expandedWorkspaces: { ...state.expandedWorkspaces, [id]: !state.expandedWorkspaces[id] } })),
  activeSessionByWorkspace: {},
  messages: [],
  busy: {},
  loading: false,
  error: null,
  wsConnected: false,
  accountInfo: {},
  accountInfoLoading: {},
  accountInfoError: {},

  clearError: () => set({ error: null }),

  init: async () => {
    set({ loading: true, error: null });
    connectWebSocket(set, get);
    try {
      const [workspaces, agents, clis, busyList, sessions] = await Promise.all([
        api.getWorkspaces(),
        api.getAgents(),
        api.getClis(),
        api.getBusySessions().catch(() => []),
        api.getAllSessions(),
      ]);
      set({
        workspaces,
        sessions,
        agents,
        clis,
        busy: Object.fromEntries(busyList.map((b) => [b.sessionId, b.workspaceId])),
      });
      void api
        .getCliModels(false)
        .then((cliModels) => set({ cliModels }))
        .catch(() => {});

      const current = get().activeWorkspaceId;
      // Sin proyectos del usuario, la app abre en Chats.
      const nextId =
        current && workspaces.some((w) => w.id === current)
          ? current
          : (workspaces.find((w) => !isChatsWorkspace(w))?.id ?? workspaces.find(isChatsWorkspace)?.id ?? null);
      if (nextId) await get().selectWorkspace(nextId);
      else set({ loading: false });
    } catch (err) {
      set({ loading: false, error: errorText(err) });
    }
  },

  selectWorkspace: async (id) => {
    // Las sesiones ya están cargadas (todas); solo cambia el proyecto activo y se cargan los mensajes.
    set((state) => ({
      activeWorkspaceId: id,
      messages: [],
      error: null,
      expandedWorkspaces: { ...state.expandedWorkspaces, [id]: true },
    }));
    const seq = ++loadSeq;
    const active = selectActiveSession(get());
    if (!active) {
      set({ loading: false });
      return;
    }
    // Fijar la sesión mostrada: si otra se vuelve "la más reciente", el chat no cambia de destino.
    set((state) => ({ loading: true, activeSessionByWorkspace: { ...state.activeSessionByWorkspace, [id]: active.id } }));
    try {
      const messages = await api.getMessages(active.id);
      if (get().activeWorkspaceId === id && selectActiveSession(get())?.id === active.id) set({ messages });
    } catch (err) {
      set({ error: errorText(err) });
    } finally {
      if (seq === loadSeq) set({ loading: false });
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
    // La sesión puede ser de otro proyecto: activa ese proyecto y esa sesión en un solo paso.
    const wsId = get().sessions.find((s) => s.id === sessionId)?.workspaceId ?? get().activeWorkspaceId;
    if (!wsId) return;
    ++loadSeq;
    set((state) => ({
      activeWorkspaceId: wsId,
      activeSessionByWorkspace: { ...state.activeSessionByWorkspace, [wsId]: sessionId },
      expandedWorkspaces: { ...state.expandedWorkspaces, [wsId]: true },
      messages: [],
      loading: false,
    }));
    try {
      const messages = await api.getMessages(sessionId);
      if (selectActiveSession(get())?.id === sessionId) set({ messages });
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  createSession: async (workspaceId) => {
    const wsId = workspaceId ?? get().activeWorkspaceId;
    if (!wsId) return;
    // La sesión nueva arranca con la misma cuenta/modelo que la actual.
    const current = selectActiveSession(get());
    try {
      const session = await api.createSession(wsId, {
        accountId: current?.accountId ?? null,
        model: current?.model ?? null,
        permissionMode: current?.permissionMode,
      });
      ++loadSeq;
      set((state) => ({
        sessions: upsertById(state.sessions, session),
        activeWorkspaceId: wsId,
        activeSessionByWorkspace: { ...state.activeSessionByWorkspace, [wsId]: session.id },
        expandedWorkspaces: { ...state.expandedWorkspaces, [wsId]: true },
        messages: [],
        loading: false,
      }));
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  updateSession: async (sessionId, patch) => {
    try {
      const session = await api.updateSession(sessionId, patch);
      set((state) => ({
        sessions: upsertById(state.sessions, session),
      }));
    } catch (err) {
      set({ error: errorText(err) });
    }
  },

  moveSession: async (sessionId, workspaceId) => {
    const wasActive = selectActiveSession(get())?.id === sessionId;
    try {
      const session = await api.moveSession(sessionId, workspaceId);
      set((state) => ({ sessions: upsertById(state.sessions, session) }));
      // La sesión abierta se sigue viendo en su proyecto nuevo.
      if (wasActive) await get().selectSession(sessionId);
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
}));
