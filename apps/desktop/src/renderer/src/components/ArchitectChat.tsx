import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentProfile,
  AgentProvider,
  EndpointPreset,
  HandoffPacket,
  Message,
  Specialist,
} from '@legion/shared';
import {
  AlertTriangle,
  ArrowRightLeft,
  Crown,
  FolderSearch,
  GitBranch,
  Loader2,
  Pencil,
  Send,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';

interface ArchitectChatProps {
  onEditPrimarySpecialist?: (specialist: Specialist) => void;
}

interface SpecialistHandoffMetadata {
  specialistId: string;
  specialistSlug: string;
  fromAccountId: string;
  toAccountId: string;
  reason: string;
}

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

function formatAccountBadge(account: AgentProfile): string {
  const provider = account.endpointPreset
    ? ENDPOINT_PRESET_LABEL[account.endpointPreset]
    : account.baseUrl
      ? 'API /v1'
      : PROVIDER_LABEL[account.provider];
  return `${account.name} · ${provider}/${account.model}`;
}

function parseHandoffMetadata(
  metadataJson: string | null
): HandoffPacket | SpecialistHandoffMetadata | null {
  if (!metadataJson) return null;
  try {
    return JSON.parse(metadataJson) as HandoffPacket | SpecialistHandoffMetadata;
  } catch {
    return null;
  }
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

export function ArchitectChat({ onEditPrimarySpecialist }: ArchitectChatProps) {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const agents = useLegionStore((s) => s.agents);
  const specialists = useLegionStore((s) => s.specialists);
  const messages = useLegionStore((s) => s.messages);
  const sending = useLegionStore((s) => s.sending);
  const wsConnected = useLegionStore((s) => s.wsConnected);
  const sendChat = useLegionStore((s) => s.sendChat);
  const switchSpecialistAccount = useLegionStore((s) => s.switchSpecialistAccount);

  const [input, setInput] = useState('');
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId]
  );

  const primarySpecialist = useMemo(
    () =>
      specialists.find((s) => s.isPrimary) ??
      specialists.find((s) => s.slug === 'legion') ??
      null,
    [specialists]
  );

  const agentById = useMemo(
    () => new Map(agents.map((a) => [a.id, a])),
    [agents]
  );

  const specialistBySlugOrId = useMemo(() => {
    const map = new Map<string, Specialist>();
    for (const sp of specialists) {
      map.set(sp.id, sp);
      map.set(sp.slug, sp);
    }
    return map;
  }, [specialists]);

  const activeAccount = useMemo(() => {
    if (primarySpecialist) {
      return agentById.get(primarySpecialist.accountId) ?? null;
    }
    return agents.find((a) => a.role === 'architect') ?? null;
  }, [primarySpecialist, agentById, agents]);

  const chatMessages = useMemo(
    () =>
      messages.filter(
        (m) => m.type === 'chat' || m.type === 'handoff' || m.type === 'system'
      ),
    [messages]
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length, sending]);

  const canSend = Boolean(
    activeWorkspaceId && (primarySpecialist || activeAccount) && !sending
  );

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if (!trimmed || !canSend) return;
    setInput('');
    await sendChat(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleSwitchPrimaryAccount = async (newAccountId: string) => {
    if (!primarySpecialist || !newAccountId || newAccountId === primarySpecialist.accountId) {
      return;
    }
    setSwitchingAccount(true);
    try {
      await switchSpecialistAccount(
        primarySpecialist.id,
        newAccountId,
        'Cambio desde Chat Principal'
      );
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setSwitchingAccount(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-900/50 px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
            <Crown className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-zinc-100">
                {primarySpecialist
                  ? `${primarySpecialist.name} (@${primarySpecialist.slug})`
                  : activeAccount
                    ? activeAccount.name
                    : 'Sin agente Legión activo'}
              </h2>
              {activeAccount && (
                <span className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  {formatAccountBadge(activeAccount)}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-zinc-400">
              {activeWorkspace
                ? `Workspace: ${activeWorkspace.name}`
                : 'Selecciona o agrega un workspace en la barra lateral'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {primarySpecialist && (
            <>
              <select
                aria-label="Cambiar cuenta de Legión"
                value={primarySpecialist.accountId}
                disabled={switchingAccount || sending}
                onChange={(e) => void handleSwitchPrimaryAccount(e.target.value)}
                className="rounded-lg border border-zinc-700/80 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    Cuenta: {a.name}
                  </option>
                ))}
              </select>

              {onEditPrimarySpecialist && (
                <button
                  type="button"
                  onClick={() => onEditPrimarySpecialist(primarySpecialist)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800"
                >
                  <Pencil className="h-3 w-3 text-indigo-400" />
                  <span>Editar prompt</span>
                </button>
              )}
            </>
          )}

          {activeWorkspace && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                activeWorkspace.mode === 'git'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {activeWorkspace.mode === 'git' ? (
                <>
                  <GitBranch className="h-3 w-3" />
                  <span>Git · {activeWorkspace.defaultBranch}</span>
                </>
              ) : (
                <>
                  <FolderSearch className="h-3 w-3" />
                  <span>Investigación</span>
                </>
              )}
            </span>
          )}

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              wsConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {wsConnected ? (
              <>
                <Wifi className="h-3 w-3" />
                <span>En vivo</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3 w-3" />
                <span>Desconectado</span>
              </>
            )}
          </span>
        </div>
      </header>

      {/* Stream */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {!activeWorkspace ? (
          <div className="flex h-full items-center justify-center">
            <div className="max-w-md rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center">
              <p className="text-sm font-medium text-zinc-200">
                Ningún workspace seleccionado
              </p>
              <p className="mt-1.5 text-xs text-zinc-400">
                Agrega una carpeta desde la barra izquierda para conversar con{' '}
                <span className="font-mono text-zinc-300">Legión (@legion)</span> y delegar a tus especialistas.
              </p>
            </div>
          </div>
        ) : chatMessages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="max-w-md rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 p-6 text-center">
              <p className="text-sm font-medium text-zinc-200">
                Listo para coordinar en {activeWorkspace.name}
              </p>
              <p className="mt-1.5 text-xs text-zinc-400">
                Describe tu objetivo a <span className="font-mono text-zinc-300">Legión (@legion)</span>. Puede planificar,
                investigar o delegar tareas aisladas a cualquier especialista de Mi Legión.
              </p>
            </div>
          </div>
        ) : (
          chatMessages.map((msg) => {
            if (msg.type === 'handoff') {
              return <HandoffCard key={msg.id} message={msg} agentById={agentById} />;
            }

            if (msg.type === 'system') {
              return (
                <div
                  key={msg.id}
                  className="mx-auto flex max-w-2xl items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-amber-300">
                        Alerta del Sistema
                      </span>
                      <span className="text-[10px] text-amber-400/70">
                        {formatTime(msg.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">
                      {msg.content}
                    </p>
                  </div>
                </div>
              );
            }

            const isHuman = msg.fromId === 'human';
            const spSender = specialistBySlugOrId.get(msg.fromId);
            const agSender = agentById.get(msg.fromId);
            const senderLabel = isHuman
              ? 'Tú'
              : spSender
                ? `${spSender.name} (@${spSender.slug})`
                : agSender?.name ?? msg.fromId;

            return (
              <div
                key={msg.id}
                className={`flex ${isHuman ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[82%] rounded-xl border px-4 py-2.5 text-xs leading-relaxed ${
                    isHuman
                      ? 'border-indigo-500/30 bg-indigo-950/35 text-zinc-100'
                      : 'border-zinc-800 bg-zinc-900/80 text-zinc-100'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-4 text-[10px]">
                    <span
                      className={`font-semibold ${
                        isHuman ? 'text-indigo-300' : 'text-emerald-300'
                      }`}
                    >
                      {senderLabel}
                    </span>
                    <span className="text-zinc-500">{formatTime(msg.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[13px] text-zinc-100">
                    {msg.content}
                  </p>
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex justify-start">
            <div className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3.5 py-2 text-xs text-zinc-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
              <span>
                {primarySpecialist
                  ? `${primarySpecialist.name} (@${primarySpecialist.slug})`
                  : activeAccount?.name ?? 'El Comandante'}{' '}
                está pensando...
              </span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-zinc-800/80 bg-zinc-950/90 p-3.5">
        <div className="flex items-end gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 p-2 focus-within:border-indigo-500/60">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!canSend}
            placeholder={
              !activeWorkspace
                ? 'Selecciona un workspace para comenzar...'
                : !primarySpecialist && !activeAccount
                  ? 'Configura un especialista principal para chatear...'
                  : `Escribe a ${
                      primarySpecialist ? `@${primarySpecialist.slug}` : activeAccount?.name
                    }... (Enter para enviar)`
            }
            className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent px-1.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!input.trim() || !canSend}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>Enviar</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function HandoffCard({
  message,
  agentById,
}: {
  message: Message;
  agentById: Map<string, AgentProfile>;
}) {
  const parsed = parseHandoffMetadata(message.metadataJson);
  const isLegacyPacket =
    parsed !== null &&
    'fromAgentName' in parsed &&
    'devSessions' in parsed &&
    Array.isArray(parsed.devSessions);
  const isSpecialistSwitch =
    parsed !== null && 'specialistSlug' in parsed && 'toAccountId' in parsed;

  return (
    <div className="mx-auto max-w-2xl rounded-xl border border-indigo-500/40 bg-indigo-950/25 p-3.5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-500/20 text-indigo-300">
            <ArrowRightLeft className="h-3.5 w-3.5" />
          </span>
          <span className="text-xs font-semibold text-indigo-200">
            Relevo de Cuenta
          </span>
        </div>
        <span className="text-[10px] text-indigo-300/70">
          {formatTime(message.createdAt)}
        </span>
      </div>

      {isLegacyPacket ? (
        <div className="mt-2 space-y-1.5 text-xs text-zinc-300">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-zinc-800 px-2 py-0.5 font-medium text-zinc-300">
              {parsed.fromAgentName}
            </span>
            <span className="text-indigo-400">→</span>
            <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-semibold text-indigo-200">
              {parsed.toAgentName}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">Motivo: {parsed.reason}</p>
          <div className="flex flex-wrap gap-2 pt-1 text-[10px]">
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
              {parsed.devSessions.length} sesiones Dev (--resume) preservadas
            </span>
            <span className="rounded-full border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-zinc-300">
              {parsed.activeTasks.length} tareas activas
            </span>
            <span className="rounded-full border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-zinc-300">
              {parsed.activeLocks.length} bloqueos activos
            </span>
          </div>
        </div>
      ) : isSpecialistSwitch ? (
        <div className="mt-2 space-y-1.5 text-xs text-zinc-300">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-indigo-300">
              @{parsed.specialistSlug}
            </span>
            <span className="rounded bg-zinc-800 px-2 py-0.5 font-medium text-zinc-300">
              {agentById.get(parsed.fromAccountId)?.name ?? parsed.fromAccountId}
            </span>
            <span className="text-indigo-400">→</span>
            <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-semibold text-indigo-200">
              {agentById.get(parsed.toAccountId)?.name ?? parsed.toAccountId}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">Motivo: {parsed.reason}</p>
          <p className="text-[10px] text-emerald-300">
            Worktree y sesiones de los demás especialistas preservados.
          </p>
        </div>
      ) : (
        <p className="mt-2 whitespace-pre-wrap text-xs text-zinc-300">
          {message.content}
        </p>
      )}
    </div>
  );
}
