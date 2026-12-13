import { useEffect, useMemo, useRef, useState } from 'react';
import { isChatsWorkspace, type AgentProfile, type AgentProvider, type ApprovalRequest, type CliCommand, type CliModelOption, type CliQuestion, type Message } from '@legion/shared';
import { AlertTriangle, Folder, FolderSearch, GitBranch, Gift, Loader2, Plus, Send, Square, Wifi, WifiOff, X } from 'lucide-react';
import { selectActiveSession, useLegionStore } from '../store/useLegionStore';
import { isVisibleAgent } from '../lib/features';
import { AccountPicker } from './AccountPicker';
import { api } from '../lib/api';
import { CHILD_STATUS_LABEL, isChildStoppable } from '../lib/childStatus';

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

const PERMISSION_LABELS = { plan: 'Solo lectura', auto: 'Puede trabajar', bypass: 'Sin preguntar' } as const;
const PERMISSION_HELP = {
  plan: 'Analiza y propone, no cambia nada',
  auto: 'Edita y corre comandos; el CLI frena lo riesgoso (modo automático del CLI)',
  bypass: 'Aprueba todo sin preguntar. Usalo si tu cuenta o CLI no tiene modo automático',
} as const;

function folderName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
}

/** Respuesta a un pedido del CLI: permiso, plan o pregunta (como cuando el CLI pregunta en la terminal). */
function ApprovalActions(props: {
  approval: ApprovalRequest;
  disabled: boolean;
  provider?: AgentProvider;
  onAnswer: (approve: boolean, answers?: Record<string, string>) => void;
}) {
  const { approval } = props;
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [showPlan, setShowPlan] = useState(true);

  if (approval.status !== 'pending') {
    let label: string;
    if (approval.status === 'expired') label = '— Sin respuesta: el turno terminó';
    else if (approval.kind === 'question')
      label =
        approval.status === 'approved'
          ? `✓ Respondido: ${Object.values(approval.answers ?? {}).join(', ') || '—'}`
          : '✕ Sin responder';
    else if (approval.kind === 'plan') label = approval.status === 'approved' ? '✓ Plan aprobado' : '✕ Plan rechazado';
    else label = approval.status === 'approved' ? '✓ Permitido' : '✕ Rechazado';
    return (
      <>
        {approval.kind === 'plan' && approval.plan && (
          <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md bg-zinc-950/60 p-2 text-[11px] text-zinc-300">
            {approval.plan}
          </pre>
        )}
        <p className="mt-1.5 text-[11px] text-amber-400/80">{label}</p>
      </>
    );
  }

  const btnYes =
    'rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-40';
  const btnNo =
    'rounded-md border border-zinc-600 px-3 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-40';

  if (approval.kind === 'question' && approval.questions?.length) {
    const questions = approval.questions;
    const toggle = (q: CliQuestion, label: string) =>
      setPicked((prev) => {
        const cur = prev[q.question] ?? [];
        const next = q.multiSelect ? (cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label]) : [label];
        return { ...prev, [q.question]: next };
      });
    const complete = questions.every((q) => (picked[q.question] ?? []).length > 0);
    return (
      <div className="mt-2 space-y-3">
        {questions.map((q) => (
          <div key={q.question}>
            <p className="mb-1.5 text-[12px] font-medium text-zinc-100">
              {q.header && (
                <span className="mr-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">{q.header}</span>
              )}
              {q.question}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {q.options.map((o) => {
                const on = (picked[q.question] ?? []).includes(o.label);
                return (
                  <button
                    key={o.label}
                    type="button"
                    disabled={props.disabled}
                    title={o.description}
                    onClick={() => toggle(q, o.label)}
                    className={`rounded-md border px-2.5 py-1 text-left text-[11px] disabled:opacity-40 ${
                      on ? 'border-emerald-500 bg-emerald-600/30 text-emerald-100' : 'border-zinc-600 text-zinc-200 hover:bg-zinc-800'
                    }`}
                  >
                    <span className="font-medium">{o.label}</span>
                    {o.description && <span className="block text-[10px] text-zinc-400">{o.description}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={props.disabled || !complete}
            onClick={() =>
              props.onAnswer(true, Object.fromEntries(questions.map((q) => [q.question, (picked[q.question] ?? []).join(', ')])))
            }
            className={btnYes}
          >
            Responder
          </button>
          <button type="button" disabled={props.disabled} onClick={() => props.onAnswer(false)} className={btnNo}>
            No responder
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {approval.kind === 'plan' && approval.plan && (
        <div className="mt-2">
          <button type="button" onClick={() => setShowPlan((v) => !v)} className="text-[11px] text-amber-300 underline">
            {showPlan ? 'Ocultar plan' : 'Ver plan'}
          </button>
          {showPlan && (
            <pre className="mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md bg-zinc-950/60 p-2 text-[11px] text-zinc-200">
              {approval.plan}
            </pre>
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" disabled={props.disabled} onClick={() => props.onAnswer(true)} className={btnYes}>
          {approval.kind === 'plan' ? 'Aprobar y ejecutar' : 'Permitir'}
        </button>
        <button type="button" disabled={props.disabled} onClick={() => props.onAnswer(false)} className={btnNo}>
          {approval.kind === 'plan' ? 'Seguir planeando' : 'Rechazar'}
        </button>
        {approval.live ? (
          <span className="text-[10px] text-amber-400/70">El CLI está esperando tu respuesta.</span>
        ) : (
          props.provider === 'antigravity' && (
            <span className="text-[10px] text-amber-400/70">
              Antigravity no permite aprobar una sola acción: se aprueba el resto de ese turno.
            </span>
          )
        )}
      </div>
    </>
  );
}

/** Modo que propone un aviso de bloqueo ('Pasá la sesión a "X"'), para ofrecer reintentar con un clic. */
function suggestedMode(content: string): keyof typeof PERMISSION_LABELS | null {
  const label = /Pasá la sesión a "([^"]+)"/.exec(content)?.[1];
  const entry = Object.entries(PERMISSION_LABELS).find(([, l]) => l === label);
  return entry ? (entry[0] as keyof typeof PERMISSION_LABELS) : null;
}

/**
 * Chat de un proyecto: varias sesiones, y en cada una se elige cuenta y modelo cuando se quiera.
 * Al cambiar de cuenta, la nueva recibe lo que no vio de la conversación.
 */
/** Qué es la cuenta: el CLI, o para las conexiones /v1 el servicio (OpenRouter, Groq, FreeLLMAPI…). */
export function SessionChat({ onOpenFreeModels }: { onOpenFreeModels?: () => void } = {}) {
  const workspaces = useLegionStore((s) => s.workspaces);
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const agents = useLegionStore((s) => s.agents);
  const cliModels = useLegionStore((s) => s.cliModels);
  const allSessions = useLegionStore((s) => s.sessions);
  const activeSession = useLegionStore(selectActiveSession);
  const messages = useLegionStore((s) => s.messages);
  const busy = useLegionStore((s) => s.busy);
  const loading = useLegionStore((s) => s.loading);
  const wsConnected = useLegionStore((s) => s.wsConnected);
  const createSession = useLegionStore((s) => s.createSession);
  const updateSession = useLegionStore((s) => s.updateSession);
  const send = useLegionStore((s) => s.send);
  const selectSession = useLegionStore((s) => s.selectSession);
  const setWorkspaceExtraDirs = useLegionStore((s) => s.setWorkspaceExtraDirs);

  const [input, setInput] = useState('');
  const [modelDraft, setModelDraft] = useState('');
  // Modelos de una conexión (agregador/API o FreeLLMAPI), con marca de gratis y de herramientas.
  const [accountModels, setAccountModels] = useState<CliModelOption[] | null>(null);
  const [accountModelsError, setAccountModelsError] = useState<string | null>(null);
  const [onlyFree, setOnlyFree] = useState(false);
  const [commands, setCommands] = useState<CliCommand[]>([]);
  const [commandIndex, setCommandIndex] = useState(0);
  const [commandsDismissed, setCommandsDismissed] = useState(false);
  const [dirsOpen, setDirsOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const workspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId]
  );
  const accounts = useMemo(() => agents.filter(isVisibleAgent), [agents]);
  const accountById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  // Cuentas usadas en las sesiones más recientes, de todos los proyectos (para "Recientes" del selector).
  const recentAccountIds = useMemo(
    () =>
      [...allSessions]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((x) => x.accountId)
        .filter((id): id is string => Boolean(id)),
    [allSessions]
  );
  const account: AgentProfile | null = activeSession?.accountId
    ? (accountById.get(activeSession.accountId) ?? null)
    : null;
  const effectiveModel = activeSession?.model || account?.model || '';
  const isEndpointAccount = Boolean(account && (account.baseUrl || account.endpointPreset));
  // FreeLLMAPI ya rota solo entre proveedores gratis: no necesita "Solo gratis".
  const isFreeLlmApi = account?.endpointPreset === 'freellmapi';
  const selectedModel = accountModels?.find((m) => m.id === effectiveModel) ?? null;
  // La lista cargó y el modelo elegido no está: probablemente ya no existe en ese servicio.
  const unknownModel = Boolean(isEndpointAccount && accountModels?.length && effectiveModel && !selectedModel);

  const accountId = account?.id ?? null;
  useEffect(() => {
    setAccountModels(null);
    setAccountModelsError(null);
    if (!accountId || !isEndpointAccount) return;
    let cancelled = false;
    api
      .getAccountModels(accountId)
      .then((res) => {
        if (cancelled) return;
        setAccountModels(res.models);
        setAccountModelsError(res.models.length === 0 ? (res.error ?? 'Sin modelos') : null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setAccountModelsError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, isEndpointAccount]);

  const sessionBusy = Boolean(activeSession && busy[activeSession.id]);
  const parentSession = activeSession?.parentSessionId
    ? (allSessions.find((s) => s.id === activeSession.parentSessionId) ?? null)
    : null;
  const childSessions = activeSession ? allSessions.filter((s) => s.parentSessionId === activeSession.id) : [];
  const canStopChild = Boolean(activeSession && isChildStoppable(activeSession.childStatus));

  useEffect(() => {
    setModelDraft(activeSession?.model ?? '');
  }, [activeSession?.id, activeSession?.model]);

  // Mientras se ve Configuración el chat está oculto y no puede scrollear: se hace al volver.
  const view = useLegionStore((s) => s.view);
  useEffect(() => {
    if (view !== 'work') return;
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sessionBusy, view]);

  // Comandos con barra del CLI de la cuenta elegida (cambian al cambiar de cuenta).
  useEffect(() => {
    setCommands([]);
    if (!activeSession?.id || !activeSession.accountId) return;
    let cancelled = false;
    api
      .listCommands(activeSession.id)
      .then((list) => {
        if (!cancelled) setCommands(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeSession?.id, activeSession?.accountId]);

  const commandQuery = /^\/(\S*)$/.exec(input)?.[1];
  const commandMatches = useMemo(() => {
    if (commandQuery === undefined) return [];
    const q = commandQuery.toLowerCase();
    return commands
      .filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)));
  }, [commands, commandQuery]);
  const showCommands = commandMatches.length > 0 && !commandsDismissed;

  useEffect(() => {
    setCommandIndex(0);
  }, [commandQuery]);

  const pickCommand = (cmd: CliCommand) => {
    setInput(`/${cmd.name} `);
    setCommandsDismissed(false);
  };

  const modelOptions = !account
    ? []
    : isEndpointAccount
      ? (accountModels ?? []).filter((m) => !onlyFree || m.free)
      : (cliModels[account.provider] ?? []);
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
    if (m.origin === 'parent_task') return 'Tarea de la principal';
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

  const isChats = isChatsWorkspace(workspace);
  const chatHeader = (
    <>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-900/50 px-5 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-zinc-100">
            {isChats ? 'Chats' : workspace.name}
            {activeSession && <span className="font-normal text-zinc-400"> · {activeSession.title}</span>}
          </h2>
          <p className="truncate font-mono text-[10px] text-zinc-500">
            {isChats ? 'Sesiones sin proyecto' : workspace.path}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!isChats && (
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 px-2.5 py-0.5 text-[11px] text-zinc-300">
            {workspace.mode === 'git' ? (
              <>
                <GitBranch className="h-3 w-3" /> {workspace.defaultBranch}
              </>
            ) : (
              <>
                <Folder className="h-3 w-3" /> Carpeta
              </>
            )}
          </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] ${
              wsConnected ? 'border-emerald-500/30 text-emerald-300' : 'border-rose-500/30 text-rose-300'
            }`}
          >
            {wsConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {wsConnected ? 'En vivo' : 'Desconectado'}
          </span>
          {onOpenFreeModels && (
            <button
              type="button"
              onClick={onOpenFreeModels}
              title="Modelos gratis: el FreeLLMAPI integrado junta las capas gratis de tus cuentas"
              className="inline-flex items-center gap-1 rounded-full border border-zinc-700 px-2.5 py-0.5 text-[11px] text-zinc-300 hover:text-zinc-100"
            >
              <Gift className="h-3 w-3" /> Modelos gratis
            </button>
          )}
        </div>
      </header>
    </>
  );

  if (!activeSession) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {chatHeader}
        <div className="flex flex-1 items-center justify-center">
          <div className="max-w-md rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center">
            <p className="text-sm font-medium text-zinc-200">
              {isChats ? 'Todavía no hay chats' : 'Este proyecto no tiene sesiones'}
            </p>
            <button
              type="button"
              onClick={() => void createSession()}
              className="mt-3 inline-flex items-center gap-1 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              <Plus className="h-3 w-3" /> Nueva sesión
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {chatHeader}

      {/* Cuenta y modelo de la sesión */}
      {activeSession && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800/60 bg-zinc-950/60 px-5 py-2 text-[11px]">
          <span className="text-zinc-500">Cuenta</span>
          <AccountPicker
            value={activeSession.accountId}
            accounts={accounts}
            recentIds={recentAccountIds}
            onChange={(id) => void updateSession(activeSession.id, { accountId: id })}
          />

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
                {[m.label !== m.id ? m.label : null, m.free ? 'gratis' : null, m.tools === false ? 'sin herramientas' : null]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            ))}
          </datalist>
          {isEndpointAccount && !isFreeLlmApi && (
            <label className="inline-flex items-center gap-1 text-zinc-400" title="Mostrar solo modelos sin costo por token">
              <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} />
              Solo gratis
              {accountModels && <span className="text-zinc-500">({accountModels.filter((m) => m.free).length})</span>}
            </label>
          )}
          {selectedModel?.tools === false && (
            <span className="text-amber-300" title="El proveedor informa que este modelo no admite herramientas">
              Este modelo no puede editar archivos ni correr comandos
            </span>
          )}
          {unknownModel && (
            <span className="text-amber-300">{effectiveModel} no está en la lista de esta cuenta: elegí otro modelo</span>
          )}
          {accountModelsError && <span className="text-rose-300">Modelos: {accountModelsError}</span>}

          <div className="ml-2 inline-flex rounded-md border border-zinc-700 p-0.5">
            {(['plan', 'auto', 'bypass'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => void updateSession(activeSession.id, { permissionMode: mode })}
                title={PERMISSION_HELP[mode]}
                className={`rounded px-2 py-0.5 ${
                  activeSession.permissionMode === mode
                    ? mode === 'bypass'
                      ? 'bg-amber-900/60 text-amber-100'
                      : 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {PERMISSION_LABELS[mode]}
              </button>
            ))}
          </div>

          <div className="relative ml-2">
            <button
              type="button"
              onClick={() => setDirsOpen((v) => !v)}
              title="Carpetas fuera del proyecto que el CLI puede leer y editar"
              className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-2 py-0.5 text-zinc-400 hover:text-zinc-200"
            >
              <FolderSearch className="h-3 w-3" />
              Carpetas extra{workspace.extraDirs.length > 0 ? ` (${workspace.extraDirs.length})` : ''}
            </button>
            {dirsOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setDirsOpen(false)} />
                <div className="absolute right-0 top-full z-20 mt-2 w-96 overflow-hidden rounded-xl border border-zinc-700/80 bg-zinc-900 shadow-2xl shadow-black/50">
                  <div className="border-b border-zinc-800 px-4 py-3">
                    <p className="text-[13px] font-medium text-zinc-100">Carpetas extra</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-zinc-500">
                      Las cuentas pueden leer y editar estas carpetas además de {workspace.name}.
                    </p>
                  </div>
                  <div className="max-h-60 overflow-y-auto p-1.5">
                    {workspace.extraDirs.length === 0 ? (
                      <p className="px-2.5 py-3 text-center text-[11px] text-zinc-500">Todavía no agregaste ninguna.</p>
                    ) : (
                      workspace.extraDirs.map((dir) => (
                        <div
                          key={dir}
                          className="group flex items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-zinc-800/70"
                        >
                          <Folder className="h-4 w-4 shrink-0 text-indigo-300" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-zinc-100">{folderName(dir)}</p>
                            <p className="truncate text-[11px] text-zinc-500" title={dir}>
                              {dir}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void setWorkspaceExtraDirs(
                                workspace.id,
                                workspace.extraDirs.filter((d) => d !== dir)
                              )
                            }
                            className="rounded p-1 text-zinc-500 opacity-0 transition hover:bg-zinc-700 hover:text-red-300 group-hover:opacity-100"
                            title="Quitar"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="border-t border-zinc-800 p-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const dir = window.legion?.selectFolder
                          ? await window.legion.selectFolder()
                          : window.prompt('Ruta de la carpeta');
                        if (dir) await setWorkspaceExtraDirs(workspace.id, [...workspace.extraDirs, dir]);
                      }}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Agregar carpeta
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Hija: de quién es la tarea */}
      {activeSession?.parentSessionId && (
        <div className="shrink-0 border-b border-zinc-800/80 bg-zinc-900/30 px-5 py-2 text-xs">
          <div className="flex items-center gap-2">
            {parentSession ? (
              <button
                type="button"
                onClick={() => void selectSession(parentSession.id)}
                className="truncate text-left font-medium text-indigo-300 hover:underline"
              >
                Tarea de «{parentSession.title}»
              </button>
            ) : (
              <span className="truncate font-medium text-zinc-300">Tarea de otra sesión</span>
            )}
            {activeSession.childStatus && (
              <span className="shrink-0 text-[10px] text-zinc-500">· {CHILD_STATUS_LABEL[activeSession.childStatus]}</span>
            )}
          </div>
          {activeSession.childTask && (
            <details className="mt-1 text-zinc-400">
              <summary className="cursor-pointer text-[11px] text-zinc-500">Ver la tarea</summary>
              <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[12px]">{activeSession.childTask}</p>
            </details>
          )}
        </div>
      )}

      {/* Principal: sus hijas */}
      {childSessions.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-zinc-800/80 bg-zinc-900/30 px-5 py-2 text-[11px]">
          <span className="text-zinc-500">Hijas:</span>
          {childSessions.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => void selectSession(c.id)}
              className="max-w-[16rem] truncate rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-zinc-300 hover:border-indigo-500/60"
            >
              {c.title}
              {c.childStatus && <span className="text-zinc-500"> · {CHILD_STATUS_LABEL[c.childStatus]}</span>}
            </button>
          ))}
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
          messages.map((msg, index) => {
            if (msg.role === 'system') {
              const suggested = suggestedMode(msg.content);
              const isLast = index === messages.length - 1;
              const retryText = [...messages.slice(0, index)].reverse().find((m) => m.role === 'user' && m.origin !== 'child_report')?.content;
              const canRetry =
                activeSession && isLast && suggested && retryText && activeSession.permissionMode !== suggested && canSend;
              return (
                <div
                  key={msg.id}
                  className="mx-auto flex max-w-2xl items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                    {msg.approval && (
                      <ApprovalActions
                        approval={msg.approval}
                        // En vivo el turno sigue abierto (la sesión está ocupada) esperando justo esta respuesta.
                        disabled={msg.approval.live ? false : sessionBusy || msg.accountId !== activeSession?.accountId}
                        provider={account?.provider}
                        onAnswer={(approve, answers) =>
                          void api.answerApproval(msg.id, approve, answers).catch((err: unknown) => {
                            window.alert(err instanceof Error ? err.message : String(err));
                          })
                        }
                      />
                    )}
                    {canRetry && activeSession && (
                      <button
                        type="button"
                        onClick={async () => {
                          await updateSession(activeSession.id, { permissionMode: suggested });
                          await send(activeSession.id, retryText);
                        }}
                        className="mt-2 rounded-md bg-amber-600/80 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-500"
                      >
                        Pasar a "{PERMISSION_LABELS[suggested]}" y reintentar
                      </button>
                    )}
                  </div>
                  <span className="text-[10px] text-amber-400/70">{formatTime(msg.createdAt)}</span>
                </div>
              );
            }
            if (msg.origin === 'child_report') {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="max-w-[82%] rounded-xl border border-sky-500/30 bg-sky-950/25 px-4 py-2.5 text-xs leading-relaxed">
                    <div className="mb-1 flex items-center justify-between gap-4 text-[10px]">
                      <span className="font-semibold text-sky-300">Aviso de Legion</span>
                      <span className="text-zinc-500">{formatTime(msg.createdAt)}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-[13px] text-zinc-100">{msg.content}</p>
                  </div>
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
      <div className="relative shrink-0 border-t border-zinc-800/80 bg-zinc-950/90 p-3.5">
        {showCommands && (
          <div className="absolute bottom-full left-3.5 right-3.5 mb-1 max-h-64 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900 p-1 shadow-xl">
            <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-zinc-500">
              Comandos de {account?.name ?? 'la cuenta'}
            </div>
            {commandMatches.map((cmd, i) => (
              <button
                key={cmd.name}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickCommand(cmd);
                }}
                onMouseEnter={() => setCommandIndex(i)}
                className={`flex w-full items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                  i === commandIndex ? 'bg-indigo-600/30 text-zinc-100' : 'text-zinc-300'
                }`}
              >
                <span className="shrink-0 font-mono">/{cmd.name}</span>
                <span className="truncate text-zinc-500">{cmd.description}</span>
                <span className="ml-auto shrink-0 text-[10px] text-zinc-600">
                  {cmd.source === 'builtin' ? 'integrado' : cmd.source === 'skill' ? 'skill' : 'comando'}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 p-2 focus-within:border-indigo-500/60">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setCommandsDismissed(false);
            }}
            onKeyDown={(e) => {
              if (showCommands) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const step = e.key === 'ArrowDown' ? 1 : -1;
                  setCommandIndex((i) => (i + step + commandMatches.length) % commandMatches.length);
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault();
                  pickCommand(commandMatches[Math.min(commandIndex, commandMatches.length - 1)]);
                  return;
                }
                if (e.key === 'Escape') {
                  setCommandsDismissed(true);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            disabled={!activeSession || !account}
            placeholder={
              !account
                ? 'Elegí una cuenta para esta sesión…'
                : `Escribile a ${account.name} · ${effectiveModel} (Enter para enviar, / para comandos)`
            }
            className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent px-1.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-50"
          />
          {(sessionBusy || canStopChild) && activeSession ? (
            <button
              type="button"
              title="Detiene el turno en curso (como Esc en el CLI)"
              onClick={() =>
                void api.cancelTurn(activeSession.id).catch((err: unknown) => {
                  window.alert(err instanceof Error ? err.message : String(err));
                })
              }
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-red-500/60 bg-red-950/40 px-3.5 text-xs font-medium text-red-200 transition hover:bg-red-900/50"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Detener</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!input.trim() || !canSend}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Enviar</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
