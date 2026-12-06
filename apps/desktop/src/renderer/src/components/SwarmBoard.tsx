import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentProfile,
  AgentProvider,
  BoardMessage,
  EndpointPreset,
  SwarmMember,
  SwarmMemberRole,
  SwarmMemberState,
  SwarmStatus,
} from '@legion/shared';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Hash,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Skull,
  UserPlus,
} from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';
import { isVisibleAgent } from '../lib/features';
import { AddSwarmMemberModal } from './AddSwarmMemberModal';

const SWARM_STATUS_META: Record<SwarmStatus, { label: string; className: string }> = {
  active: {
    label: 'Activo',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  paused: {
    label: 'Pausado',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  done: {
    label: 'Completado',
    className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
};

const MEMBER_STATE_META: Record<SwarmMemberState, { label: string; className: string }> = {
  working: {
    label: 'Trabajando',
    className: 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200 animate-pulse',
  },
  waiting: {
    label: 'Esperando',
    className: 'border-zinc-700 bg-zinc-800 text-zinc-300',
  },
  rate_limited: {
    label: 'Límite cuota',
    className: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
  },
  stopped: {
    label: 'Detenido',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  killed: {
    label: 'Finalizado',
    className: 'border-zinc-800 bg-zinc-900 text-zinc-500',
  },
};

const MEMBER_ROLE_LABEL: Record<SwarmMemberRole, string> = {
  coordinator: 'Coordinador',
  worker: 'Worker',
  verifier: 'Verificador',
};

const PROVIDER_LABEL: Record<AgentProvider, string> = {
  antigravity: 'Antigravity',
  claude: 'Claude',
  opencode: 'OpenCode',
  mock: 'Mock',
};

const ENDPOINT_PRESET_LABEL: Record<EndpointPreset, string> = {
  legion_free_pool: 'Free Pool',
  freellmapi: 'FreeLLMAPI',
  ollama: 'Ollama',
  ollama_cloud: 'Ollama Cloud',
  openrouter: 'OpenRouter',
  huggingface: 'HuggingFace',
  kilocode: 'Kilo Code',
  opencode_zen: 'OpenCode Zen',
  deepseek: 'DeepSeek',
  groq: 'Groq',
  cerebras: 'Cerebras',
  google_ai_studio: 'AI Studio',
  github_models: 'GitHub Models',
  nvidia_nim: 'NVIDIA NIM',
  mistral: 'Mistral',
  custom: 'API /v1',
};

function formatAgentProvider(agent: AgentProfile): string {
  if (agent.endpointPreset) return ENDPOINT_PRESET_LABEL[agent.endpointPreset];
  if (agent.baseUrl) return 'API /v1';
  return PROVIDER_LABEL[agent.provider];
}

function formatBoardTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function renderHighlightedText(text: string) {
  const tokens = text.split(/(@#[a-z0-9_-]+|@[a-z0-9][a-z0-9_-]*)/gi);
  return tokens.map((part, idx) => {
    if (/^(@#[a-z0-9_-]+|@[a-z0-9][a-z0-9_-]*)$/i.test(part)) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-block rounded bg-indigo-500/20 px-1 py-0.5 font-mono text-[11px] font-semibold text-indigo-300"
        >
          {part}
        </span>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function SwarmBoard() {
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const agents = useLegionStore((s) => s.agents);
  const swarms = useLegionStore((s) => s.swarms);
  const activeSwarmId = useLegionStore((s) => s.activeSwarmId);
  const swarmChannels = useLegionStore((s) => s.swarmChannels);
  const swarmMembers = useLegionStore((s) => s.swarmMembers);
  const boardMessages = useLegionStore((s) => s.boardMessages);
  const swarmLoading = useLegionStore((s) => s.swarmLoading);

  const selectSwarm = useLegionStore((s) => s.selectSwarm);
  const createSwarm = useLegionStore((s) => s.createSwarm);
  const switchSwarmMemberAccount = useLegionStore((s) => s.switchSwarmMemberAccount);
  const killSwarmMember = useLegionStore((s) => s.killSwarmMember);
  const postBoardMessage = useLegionStore((s) => s.postBoardMessage);
  const createSwarmChannel = useLegionStore((s) => s.createSwarmChannel);
  const pauseSwarm = useLegionStore((s) => s.pauseSwarm);
  const resumeSwarm = useLegionStore((s) => s.resumeSwarm);
  const checkSwarmStall = useLegionStore((s) => s.checkSwarmStall);

  const [showNewSwarm, setShowNewSwarm] = useState(false);
  const [newSwarmTitle, setNewSwarmTitle] = useState('');
  const [newSwarmMaxTurns, setNewSwarmMaxTurns] = useState('30');
  const [showAddMember, setShowAddMember] = useState(false);

  const [selectedChannel, setSelectedChannel] = useState<string>('__all__');
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelTopic, setNewChannelTopic] = useState('');

  const [composerChannel, setComposerChannel] = useState('main');
  const [composerText, setComposerText] = useState('');
  const [posting, setPosting] = useState(false);
  const [busyMember, setBusyMember] = useState<string | null>(null);

  const boardEndRef = useRef<HTMLDivElement | null>(null);

  const activeSwarm = useMemo(
    () => swarms.find((s) => s.id === activeSwarmId) ?? null,
    [swarms, activeSwarmId]
  );

  const agentById = useMemo(
    () => new Map(agents.map((a) => [a.id, a])),
    [agents]
  );

  const filteredMessages = useMemo(() => {
    if (selectedChannel === '__all__') return boardMessages;
    return boardMessages.filter((m) => m.channel === selectedChannel);
  }, [boardMessages, selectedChannel]);

  const activeWorkersForMention = useMemo(
    () => swarmMembers.filter((m) => m.state !== 'killed'),
    [swarmMembers]
  );

  useEffect(() => {
    if (selectedChannel !== '__all__' && swarmChannels.some((c) => c.name === selectedChannel)) {
      setComposerChannel(selectedChannel);
    } else if (!swarmChannels.some((c) => c.name === composerChannel)) {
      setComposerChannel(swarmChannels[0]?.name ?? 'main');
    }
  }, [selectedChannel, swarmChannels, composerChannel]);

  useEffect(() => {
    boardEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [filteredMessages.length]);

  const handleCreateSwarm = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSwarmTitle.trim();
    if (!title || !activeWorkspaceId) return;
    const parsedTurns = Number.parseInt(newSwarmMaxTurns, 10);
    try {
      await createSwarm(title, Number.isFinite(parsedTurns) && parsedTurns > 0 ? parsedTurns : 30);
      setNewSwarmTitle('');
      setShowNewSwarm(false);
    } catch {
      // Error surfaced via store.error
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newChannelName.trim().replace(/^#/, '').toLowerCase();
    if (!clean) return;
    try {
      await createSwarmChannel(clean, newChannelTopic.trim() || undefined);
      setNewChannelName('');
      setNewChannelTopic('');
      setShowNewChannel(false);
      setSelectedChannel(clean);
    } catch {
      // Error surfaced via store.error
    }
  };

  const handleSwitchAccount = async (member: SwarmMember, newAgentId: string) => {
    if (!newAgentId || newAgentId === member.agentId) return;
    setBusyMember(member.name);
    try {
      await switchSwarmMemberAccount(
        member.name,
        newAgentId,
        'Failover de cuenta desde Swarm Board'
      );
    } catch {
      // Error surfaced via store.error
    } finally {
      setBusyMember(null);
    }
  };

  const handleKillMember = async (memberName: string) => {
    setBusyMember(memberName);
    try {
      await killSwarmMember(memberName);
    } catch {
      // Error surfaced via store.error
    } finally {
      setBusyMember(null);
    }
  };

  const handlePost = async () => {
    const trimmed = composerText.trim();
    if (!trimmed || !activeSwarm || posting) return;
    setPosting(true);
    try {
      await postBoardMessage(trimmed, composerChannel);
      setComposerText('');
    } catch {
      // Error surfaced via store.error
    } finally {
      setPosting(false);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handlePost();
    }
  };

  const insertMention = (mention: string) => {
    setComposerText((prev) => {
      const prefix = prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? `${prev} ` : prev;
      return `${prefix}${mention} `;
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-950">
      {/* Top Swarm Bar */}
      <div className="shrink-0 border-b border-zinc-800/80 bg-zinc-900/40 px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeSwarmId ?? ''}
              onChange={(e) => {
                if (e.target.value) void selectSwarm(e.target.value);
              }}
              disabled={!activeWorkspaceId || swarms.length === 0 || swarmLoading}
              className="rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
            >
              {swarms.length === 0 ? (
                <option value="">Sin swarms en este workspace</option>
              ) : (
                swarms.map((sw) => (
                  <option key={sw.id} value={sw.id}>
                    {sw.title}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              disabled={!activeWorkspaceId}
              onClick={() => setShowNewSwarm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>+ Nuevo Swarm</span>
            </button>

            {activeSwarm && (
              <>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    SWARM_STATUS_META[activeSwarm.status].className
                  }`}
                >
                  {SWARM_STATUS_META[activeSwarm.status].label}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                  <Activity className="h-3 w-3 text-indigo-400" />
                  {activeSwarm.turnCount}/{activeSwarm.maxTurns} turnos
                </span>
              </>
            )}
          </div>

          {activeSwarm && (
            <div className="flex items-center gap-1.5">
              {activeSwarm.status === 'active' ? (
                <button
                  type="button"
                  onClick={() => void pauseSwarm()}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/20"
                >
                  <Pause className="h-3 w-3" />
                  <span>Pausar</span>
                </button>
              ) : activeSwarm.status === 'paused' ? (
                <button
                  type="button"
                  onClick={() => void resumeSwarm()}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25"
                >
                  <Play className="h-3 w-3" />
                  <span>Reanudar</span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => void checkSwarmStall()}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-zinc-800"
              >
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                <span>Detectar bloqueo</span>
              </button>
            </div>
          )}
        </div>

        {showNewSwarm && (
          <form
            onSubmit={(e) => void handleCreateSwarm(e)}
            className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/90 p-2"
          >
            <input
              type="text"
              required
              value={newSwarmTitle}
              onChange={(e) => setNewSwarmTitle(e.target.value)}
              placeholder="Título del Swarm (ej. Refactor Auth + Tests)"
              className="min-w-[200px] flex-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-zinc-400">Máx. turnos:</span>
              <input
                type="number"
                min={1}
                max={200}
                value={newSwarmMaxTurns}
                onChange={(e) => setNewSwarmMaxTurns(e.target.value)}
                className="w-16 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowNewSwarm(false)}
              className="rounded px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!newSwarmTitle.trim()}
              className="rounded bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              Crear
            </button>
          </form>
        )}
      </div>

      {!activeWorkspaceId ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <p className="text-xs text-zinc-500">
            Selecciona un workspace en la barra lateral para gestionar Swarms.
          </p>
        </div>
      ) : !activeSwarm ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="max-w-md rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 p-6 text-center">
            <Layers className="mx-auto h-7 w-7 text-indigo-400" />
            <p className="mt-2 text-sm font-semibold text-zinc-200">
              No hay ningún Swarm en este workspace
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              Crea un Swarm para coordinar workers cross-vendor en un tablero compartido
              con canales, @menciones y failover de cuentas sin perder contexto.
            </p>
            <button
              type="button"
              onClick={() => setShowNewSwarm(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Crear primer Swarm</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Swarm Roster Strip */}
          <section className="shrink-0 border-b border-zinc-800/80 bg-zinc-900/20 px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Roster vivo del Swarm ({swarmMembers.length})
              </span>
              <button
                type="button"
                onClick={() => setShowAddMember(true)}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
              >
                <UserPlus className="h-3 w-3 text-emerald-400" />
                <span>+ Agregar worker</span>
              </button>
            </div>

            {swarmMembers.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Agrega al menos un @coordinator o worker para empezar a postear en el tablero.
              </p>
            ) : (
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {swarmMembers.map((member) => {
                  const boundAgent = agentById.get(member.agentId);
                  const stateMeta = MEMBER_STATE_META[member.state];
                  const isKilled = member.state === 'killed';
                  const isBusy = busyMember === member.name;

                  return (
                    <div
                      key={member.id}
                      className={`w-64 shrink-0 rounded-xl border p-2.5 transition ${
                        isKilled
                          ? 'border-zinc-800/60 bg-zinc-950/50 opacity-55'
                          : member.state === 'rate_limited'
                            ? 'border-rose-500/40 bg-rose-950/20'
                            : 'border-zinc-800 bg-zinc-900/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-mono text-xs font-bold text-indigo-300">
                            @{member.name}
                          </span>
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                            {MEMBER_ROLE_LABEL[member.role]}
                          </span>
                        </div>
                        <span
                          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${stateMeta.className}`}
                        >
                          {stateMeta.label}
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] text-zinc-400">
                        <span className="truncate font-mono">
                          {boundAgent
                            ? `${boundAgent.name} · ${formatAgentProvider(boundAgent)}/${
                                member.modelOverride ?? boundAgent.model
                              }`
                            : member.agentId}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-zinc-500">
                        <GitBranch className="h-3 w-3 shrink-0 text-sky-400" />
                        <span className="truncate font-mono">
                          {member.branchName ??
                            (member.workspaceMode === 'worktree' ? 'worktree' : 'inherit')}
                        </span>
                      </div>

                      {member.lastError && member.state === 'rate_limited' && (
                        <p className="mt-1 truncate rounded border border-rose-500/30 bg-rose-950/40 px-1.5 py-0.5 text-[10px] text-rose-200">
                          {member.lastError}
                        </p>
                      )}

                      {!isKilled && (
                        <div className="mt-2 flex items-center gap-1.5">
                          <select
                            aria-label={`Cambiar cuenta de @${member.name}`}
                            title="Cambiar cuenta (failover en vivo)"
                            value={member.agentId}
                            disabled={isBusy}
                            onChange={(e) => void handleSwitchAccount(member, e.target.value)}
                            className="min-w-0 flex-1 rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-1 text-[10px] text-zinc-200 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                          >
                            {agents
                              .filter((a) => isVisibleAgent(a) || a.id === member.agentId)
                              .map((a) => (
                              <option key={a.id} value={a.id}>
                                Cambiar cuenta: {a.name} ({formatAgentProvider(a)})
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleKillMember(member.name)}
                            title={`Matar miembro @${member.name}`}
                            className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-40"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Skull className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Channel Tabs */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-950 px-4 py-2">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedChannel('__all__')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  selectedChannel === '__all__'
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                }`}
              >
                * Todo
              </button>

              {swarmChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSelectedChannel(ch.name)}
                  title={ch.topic || `#${ch.name}`}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-xs transition ${
                    selectedChannel === ch.name
                      ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-500/40'
                      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                  }`}
                >
                  <Hash className="h-3 w-3" />
                  <span>{ch.name}</span>
                </button>
              ))}

              <button
                type="button"
                onClick={() => setShowNewChannel((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-dashed border-zinc-700 px-2 py-1 text-[11px] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200"
              >
                <Plus className="h-3 w-3" />
                <span>+ Canal</span>
              </button>
            </div>
          </div>

          {showNewChannel && (
            <form
              onSubmit={(e) => void handleCreateChannel(e)}
              className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900/60 px-4 py-2"
            >
              <input
                type="text"
                required
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                placeholder="Nombre canal (ej. backend)"
                className="w-40 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={newChannelTopic}
                onChange={(e) => setNewChannelTopic(e.target.value)}
                placeholder="Tema (opcional)"
                className="min-w-[160px] flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNewChannel(false)}
                className="rounded px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!newChannelName.trim()}
                className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                Crear canal
              </button>
            </form>
          )}

          {/* Numbered Board Stream */}
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
            {filteredMessages.length === 0 ? (
              <div className="flex h-full items-center justify-center">
                <p className="text-xs text-zinc-500">
                  El tablero está vacío. Publica un mensaje mencionando a un miembro (ej.{' '}
                  <span className="font-mono text-indigo-300">@coordinator</span>) para
                  despertarlo.
                </p>
              </div>
            ) : (
              filteredMessages.map((msg) => <BoardMessageCard key={msg.id} msg={msg} />)
            )}
            <div ref={boardEndRef} />
          </div>

          {/* Board Composer */}
          <div className="shrink-0 border-t border-zinc-800/80 bg-zinc-950 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-medium text-zinc-500">Mencionar:</span>
              <button
                type="button"
                onClick={() => insertMention('@all')}
                className="rounded border border-zinc-700/80 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 transition hover:border-indigo-500/50 hover:text-indigo-200"
              >
                @all
              </button>
              {activeWorkersForMention.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => insertMention(`@${m.name}`)}
                  className="rounded border border-zinc-700/80 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300 transition hover:border-indigo-500/60 hover:bg-indigo-950/40"
                >
                  @{m.name}
                </button>
              ))}
            </div>

            <div className="flex items-end gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-2 focus-within:border-indigo-500/60">
              <select
                aria-label="Canal de destino"
                value={composerChannel}
                onChange={(e) => setComposerChannel(e.target.value)}
                className="h-9 shrink-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 font-mono text-[11px] text-zinc-200 focus:border-indigo-500 focus:outline-none"
              >
                {swarmChannels.length === 0 ? (
                  <option value="main">#main</option>
                ) : (
                  swarmChannels.map((ch) => (
                    <option key={ch.id} value={ch.name}>
                      #{ch.name}
                    </option>
                  ))
                )}
              </select>

              <textarea
                rows={2}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Publica en el tablero... Usa @nombre o @all para despertar workers (Enter para enviar)"
                className="max-h-36 min-h-[40px] flex-1 resize-none bg-transparent px-1.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />

              <button
                type="button"
                disabled={!composerText.trim() || posting}
                onClick={() => void handlePost()}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {posting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>Publicar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <AddSwarmMemberModal
        isOpen={showAddMember}
        onClose={() => setShowAddMember(false)}
      />
    </div>
  );
}

function BoardMessageCard({ msg }: { msg: BoardMessage }) {
  const isRateLimit = msg.text.includes('[rate_limit]');

  const cardClass = isRateLimit
    ? 'border-rose-500/45 bg-rose-950/25'
    : msg.isStall
      ? 'border-amber-500/45 bg-amber-950/25'
      : msg.isDone
        ? 'border-emerald-500/30 bg-emerald-950/15'
        : 'border-zinc-800/90 bg-zinc-900/60';

  return (
    <article className={`rounded-xl border px-3.5 py-2.5 text-xs ${cardClass}`}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] font-bold text-zinc-300">
            #{msg.seq}
          </span>
          <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            #{msg.channel}
          </span>
          <span className="font-mono text-xs font-semibold text-indigo-300">
            @{msg.authorName}
          </span>

          {msg.isDone && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              [done]
            </span>
          )}

          {msg.isStall && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
              <AlertTriangle className="h-3 w-3" />
              [stall]
            </span>
          )}

          {isRateLimit && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
              <AlertTriangle className="h-3 w-3" />
              [rate_limit]
            </span>
          )}
        </div>

        <span className="font-mono text-[10px] text-zinc-500">
          {formatBoardTime(msg.createdAt)}
        </span>
      </div>

      <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-zinc-200">
        {renderHighlightedText(msg.text)}
      </p>
    </article>
  );
}
