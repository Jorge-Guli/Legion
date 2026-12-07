import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentProfile, AgentProvider, Message } from '@legion/shared';
import { AlertTriangle, FolderSearch, GitBranch, Loader2, Plus, Send, Wifi, WifiOff, X } from 'lucide-react';
import { selectActiveSession, useLegionStore } from '../store/useLegionStore';
import { isVisibleAgent } from '../lib/features';

const PROVIDER_LABEL: Record<AgentProvider, string> = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  opencode: 'OpenCode',
  mock: 'Mock',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Chat de un proyecto: varias sesiones, y en cada una se elige cuenta y modelo cuando se quiera.
 * Al cambiar de cuenta, la nueva recibe lo que no vio de la conversación.
 */
export function SessionChat() {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const agents = useLegionStore((s) => s.agents);
  const cliModels = useLegionStore((s) => s.cliModels);
  const sessions = useLegionStore((s) => s.sessions);
  const activeSession = useLegionStore(selectActiveSession);
  const messages = useLegionStore((s) => s.messages);
  const busy = useLegionStore((s) => s.busy);
  const loading = useLegionStore((s) => s.loading);
  const wsConnected = useLegionStore((s) => s.wsConnected);
  const selectSession = useLegionStore((s) => s.selectSession);
  const createSession = useLegionStore((s) => s.createSession);
  const updateSession = useLegionStore((s) => s.updateSession);
  const deleteSession = useLegionStore((s) => s.deleteSession);
  const send = useLegionStore((s) => s.send);

  const [input, setInput] = useState('');
  const [modelDraft, setModelDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const workspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId]
  );
  const accounts = useMemo(() => agents.filter(isVisibleAgent), [agents]);
  const accountById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const account: AgentProfile | null = activeSession?.accountId
    ? (accountById.get(activeSession.accountId) ?? null)
    : null;
  const effectiveModel = activeSession?.model || account?.model || '';
  const sessionBusy = Boolean(activeSession && busy[activeSession.id]);

  useEffect(() => {
    setModelDraft(activeSession?.model ?? '');
  }, [activeSession?.id, activeSession?.model]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sessionBusy]);

  const modelOptions = account ? (cliModels[account.provider] ?? []) : [];
  const canSend = Boolean(activeSession && account && !sessionBusy && !loading);

  const submit = async () => {
    const text = input.trim();
    if (!text || !canSend || !activeSession) return;
    setInput('');
    await send(activeSession.id, text);
  };

  const commitModel = () => {
    if (!activeSession) return;
    const next = modelDraft.trim() || null;
    if (next !== activeSession.model) void updateSession(activeSession.id, { model: next });
  };

  const labelFor = (m: Message): string => {
    if (m.role === 'user') return 'Vos';
    const name = m.accountId ? (accountById.get(m.accountId)?.name ?? m.accountId) : 'Asistente';
    return m.model ? `${name} · ${m.model}` : name;
  };

  if (!workspace) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="max-w-md rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center">
          <p className="text-sm font-medium text-zinc-200">Ningún proyecto seleccionado</p>
          <p className="mt-1.5 text-xs text-zinc-400">Agregá una carpeta desde la barra izquierda.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Proyecto */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-900/50 px-5 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-zinc-100">{workspace.name}</h2>
          <p className="truncate font-mono text-[10px] text-zinc-500">{workspace.path}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 px-2.5 py-0.5 text-[11px] text-zinc-300">
            {workspace.mode === 'git' ? (
              <>
                <GitBranch className="h-3 w-3" /> {workspace.defaultBranch}
              </>
            ) : (
              <>
                <FolderSearch className="h-3 w-3" /> Carpeta
              </>
            )}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] ${
              wsConnected ? 'border-emerald-500/30 text-emerald-300' : 'border-rose-500/30 text-rose-300'
            }`}
          >
            {wsConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {wsConnected ? 'En vivo' : 'Desconectado'}
          </span>
        </div>
      </header>

      {/* Sesiones */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-zinc-800/60 bg-zinc-950/80 px-5 py-1.5">
        {sessions.map((s) => {
          const selected = s.id === activeSession?.id;
          return (
            <div
              key={s.id}
              className={`group inline-flex shrink-0 items-center rounded-md text-[11px] font-medium transition ${
                selected ? 'bg-zinc-800 text-zinc-100 ring-1 ring-zinc-600' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
              }`}
            >
              <button
                type="button"
                onClick={() => void selectSession(s.id)}
                onDoubleClick={() => {
                  const title = window.prompt('Nombre de la sesión', s.title);
                  if (title && title.trim()) void updateSession(s.id, { title: title.trim() });
                }}
                title="Doble clic para renombrar"
                className="inline-flex items-center gap-1.5 py-1 pl-2.5 pr-1.5"
              >
                {busy[s.id] && <Loader2 className="h-3 w-3 animate-spin text-indigo-300" />}
                <span>{s.title}</span>
              </button>
              {selected && sessions.length > 1 && !busy[s.id] && (
                <button
                  type="button"
                  aria-label="Borrar sesión"
                  onClick={() => {
                    if (window.confirm(`¿Borrar la sesión "${s.title}" y sus mensajes?`)) void deleteSession(s.id);
                  }}
                  className="mr-1 rounded p-0.5 text-zinc-500 hover:text-rose-300"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => void createSession()}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-dashed border-zinc-600 px-2 py-1 text-[11px] text-zinc-400 transition hover:text-zinc-200"
        >
          <Plus className="h-3 w-3" /> Sesión
        </button>
      </div>

      {/* Cuenta y modelo de la sesión */}
      {activeSession && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800/60 bg-zinc-950/60 px-5 py-2 text-[11px]">
          <label className="text-zinc-500" htmlFor="session-account">
            Cuenta
          </label>
          <select
            id="session-account"
            value={activeSession.accountId ?? ''}
            onChange={(e) => void updateSession(activeSession.id, { accountId: e.target.value || null })}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-100 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">Elegí una cuenta…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({PROVIDER_LABEL[a.provider]}){a.status === 'rate_limited' ? ' · sin cuota' : ''}
              </option>
            ))}
          </select>

          <label className="ml-2 text-zinc-500" htmlFor="session-model">
            Modelo
          </label>
          <input
            id="session-model"
            list="session-model-options"
            value={modelDraft}
            disabled={!account}
            placeholder={account ? `${account.model} (de la cuenta)` : '—'}
            onChange={(e) => setModelDraft(e.target.value)}
            onBlur={commitModel}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            className="w-56 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />
          <datalist id="session-model-options">
            {modelOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </datalist>

          <div className="ml-2 inline-flex rounded-md border border-zinc-700 p-0.5">
            {(['plan', 'acceptEdits'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => void updateSession(activeSession.id, { permissionMode: mode })}
                className={`rounded px-2 py-0.5 ${
                  activeSession.permissionMode === mode ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {mode === 'plan' ? 'Solo lectura' : 'Puede editar'}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Conversación */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {messages.length === 0 && !sessionBusy ? (
          <div className="flex h-full items-center justify-center">
            <div className="max-w-md rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 p-6 text-center">
              <p className="text-sm font-medium text-zinc-200">Sesión nueva en {workspace.name}</p>
              <p className="mt-1.5 text-xs text-zinc-400">
                Escribí como lo harías en el CLI. Podés cambiar de cuenta o de modelo en cualquier momento: la
                cuenta nueva recibe la conversación y sigue donde quedó.
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'system') {
              return (
                <div
                  key={msg.id}
                  className="mx-auto flex max-w-2xl items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <p className="min-w-0 flex-1 whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  <span className="text-[10px] text-amber-400/70">{formatTime(msg.createdAt)}</span>
                </div>
              );
            }
            const isUser = msg.role === 'user';
            return (
              <div key={msg.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[82%] rounded-xl border px-4 py-2.5 text-xs leading-relaxed ${
                    isUser ? 'border-indigo-500/30 bg-indigo-950/35' : 'border-zinc-800 bg-zinc-900/80'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-4 text-[10px]">
                    <span className={`font-semibold ${isUser ? 'text-indigo-300' : 'text-emerald-300'}`}>
                      {labelFor(msg)}
                    </span>
                    <span className="text-zinc-500">{formatTime(msg.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[13px] text-zinc-100">{msg.content}</p>
                </div>
              </div>
            );
          })
        )}

        {sessionBusy && (
          <div className="flex justify-start">
            <div className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3.5 py-2 text-xs text-zinc-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
              <span>{account ? `${account.name} · ${effectiveModel}` : 'La cuenta'} está trabajando…</span>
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
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            disabled={!activeSession || !account}
            placeholder={
              !account
                ? 'Elegí una cuenta para esta sesión…'
                : `Escribile a ${account.name} · ${effectiveModel} (Enter para enviar)`
            }
            className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent px-1.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!input.trim() || !canSend}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sessionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            <span>Enviar</span>
          </button>
        </div>
      </div>
    </div>
  );
}
