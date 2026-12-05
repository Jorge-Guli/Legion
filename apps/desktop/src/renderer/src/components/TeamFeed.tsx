import { useEffect, useMemo, useState } from 'react';
import type { MessageType, TaskStatus } from '@legion/shared';
import {
  CheckCircle2,
  Circle,
  Clock,
  Eye,
  Loader2,
  Lock,
  MessageSquareCode,
  Send,
} from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';

const TASK_STATUS_META: Record<
  TaskStatus,
  { label: string; className: string; Icon: typeof Circle }
> = {
  todo: {
    label: 'Pendiente',
    className: 'border-zinc-700 bg-zinc-800/80 text-zinc-300',
    Icon: Circle,
  },
  in_progress: {
    label: 'En progreso',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    Icon: Clock,
  },
  review: {
    label: 'En revisión',
    className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    Icon: Eye,
  },
  done: {
    label: 'Completada',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    Icon: CheckCircle2,
  },
};

const MESSAGE_TYPE_BADGE: Partial<
  Record<MessageType, { label: string; className: string }>
> = {
  task: {
    label: 'Tarea',
    className: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
  },
  reply: {
    label: 'Respuesta',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  review: {
    label: 'Revisión',
    className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
};

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

export function TeamFeed() {
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const agents = useLegionStore((s) => s.agents);
  const specialists = useLegionStore((s) => s.specialists);
  const messages = useLegionStore((s) => s.messages);
  const tasks = useLegionStore((s) => s.tasks);
  const locks = useLegionStore((s) => s.locks);
  const sending = useLegionStore((s) => s.sending);
  const delegateTask = useLegionStore((s) => s.delegateTask);

  const delegatableSpecialists = useMemo(() => {
    const enabledNonPrimary = specialists.filter((s) => s.enabled && !s.isPrimary);
    return enabledNonPrimary.length > 0 ? enabledNonPrimary : specialists;
  }, [specialists]);

  const agentById = useMemo(
    () => new Map(agents.map((a) => [a.id, a])),
    [agents]
  );

  const specialistByIdOrSlug = useMemo(() => {
    const map = new Map<string, (typeof specialists)[number]>();
    for (const sp of specialists) {
      map.set(sp.id, sp);
      map.set(sp.slug, sp);
    }
    return map;
  }, [specialists]);

  const resolveActorName = (idOrSlug: string): string => {
    if (idOrSlug === 'human') return 'Tú';
    if (idOrSlug === 'system') return 'Sistema';
    const sp = specialistByIdOrSlug.get(idOrSlug);
    if (sp) return `@${sp.slug}`;
    return agentById.get(idOrSlug)?.name ?? idOrSlug;
  };

  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [taskTitle, setTaskTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [dispatching, setDispatching] = useState(false);

  useEffect(() => {
    if (delegatableSpecialists.length === 0) {
      setSelectedSlug('');
      return;
    }
    if (!delegatableSpecialists.some((s) => s.slug === selectedSlug)) {
      setSelectedSlug(delegatableSpecialists[0].slug);
    }
  }, [delegatableSpecialists, selectedSlug]);

  const teamMessages = useMemo(
    () =>
      messages
        .filter((m) => m.type === 'task' || m.type === 'reply' || m.type === 'review')
        .slice()
        .reverse(),
    [messages]
  );

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPrompt = prompt.trim();
    if (!activeWorkspaceId || !selectedSlug || !trimmedPrompt || dispatching) return;
    setDispatching(true);
    try {
      await delegateTask(selectedSlug, trimmedPrompt, taskTitle.trim() || undefined);
      setTaskTitle('');
      setPrompt('');
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col divide-y divide-zinc-800/80 overflow-y-auto">
      {/* Quick-dispatch form */}
      <section className="shrink-0 p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Delegación directa a Especialista
          </h3>
          {delegatableSpecialists.length === 0 && (
            <span className="text-[10px] text-amber-400">Sin especialistas</span>
          )}
        </div>

        <form onSubmit={(e) => void handleDispatch(e)} className="space-y-2">
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <select
              value={selectedSlug}
              onChange={(e) => setSelectedSlug(e.target.value)}
              disabled={delegatableSpecialists.length === 0 || dispatching}
              className="rounded-md border border-zinc-700/80 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
            >
              {delegatableSpecialists.length === 0 ? (
                <option value="">Sin especialistas habilitados</option>
              ) : (
                delegatableSpecialists.map((sp) => {
                  const account = agentById.get(sp.accountId);
                  return (
                    <option key={sp.id} value={sp.slug}>
                      @{sp.slug} · {sp.name} ({account?.name ?? sp.accountId})
                    </option>
                  );
                })
              )}
            </select>

            <input
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              disabled={
                !activeWorkspaceId || delegatableSpecialists.length === 0 || dispatching
              }
              placeholder="Título de tarea (opcional)"
              className="rounded-md border border-zinc-700/80 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
            />
          </div>

          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={
              !activeWorkspaceId || delegatableSpecialists.length === 0 || dispatching
            }
            placeholder="Instrucción directa al especialista (sesión --resume aislada y worktree según perfil)..."
            className="w-full resize-none rounded-md border border-zinc-700/80 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />

          <button
            type="submit"
            disabled={
              !activeWorkspaceId ||
              !selectedSlug ||
              !prompt.trim() ||
              dispatching ||
              sending
            }
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {dispatching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>{dispatching ? 'Ejecutando especialista...' : 'Delegar tarea'}</span>
          </button>
        </form>
      </section>

      {/* Tasks checklist */}
      <section className="shrink-0 p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Tareas ({tasks.length})
          </h3>
        </div>

        {tasks.length === 0 ? (
          <p className="text-xs text-zinc-500">Sin tareas registradas en este workspace.</p>
        ) : (
          <ul className="space-y-1.5">
            {tasks.map((task) => {
              const meta = TASK_STATUS_META[task.status];
              const StatusIcon = meta.Icon;
              const assignee = task.assignedAgentId
                ? resolveActorName(task.assignedAgentId)
                : 'Sin asignar';

              return (
                <li
                  key={task.id}
                  className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <StatusIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <span
                        className={`text-xs font-medium ${
                          task.status === 'done'
                            ? 'text-zinc-500 line-through'
                            : 'text-zinc-200'
                        }`}
                      >
                        {task.title}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${meta.className}`}
                    >
                      {meta.label}
                    </span>
                  </div>
                  <p className="mt-1 pl-5 text-[10px] text-zinc-500">
                    Asignado a: {assignee}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Active File Locks */}
      <section className="shrink-0 p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Bloqueos de archivos ({locks.length})
          </h3>
        </div>

        {locks.length === 0 ? (
          <p className="text-xs text-zinc-500">Sin bloqueos de archivos activos.</p>
        ) : (
          <ul className="space-y-1.5">
            {locks.map((lock) => {
              const ownerName = resolveActorName(lock.agentId);
              return (
                <li
                  key={lock.id}
                  className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center gap-1.5 font-mono text-[11px] text-amber-200">
                    <Lock className="h-3 w-3 shrink-0 text-amber-400" />
                    <span className="truncate">{lock.filePath}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Por {ownerName}</span>
                    <span>Expira {formatShortTime(lock.expiresAt)}</span>
                  </div>
                  {lock.reason && (
                    <p className="mt-0.5 text-[10px] text-zinc-400">{lock.reason}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Live Inter-Agent Feed */}
      <section className="flex-1 p-3">
        <div className="mb-2 flex items-center gap-1.5">
          <MessageSquareCode className="h-3.5 w-3.5 text-zinc-400" />
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Actividad inter-agentes
          </h3>
        </div>

        {teamMessages.length === 0 ? (
          <p className="text-xs text-zinc-500">
            Aquí aparecerán las delegaciones, respuestas de especialistas y revisiones.
          </p>
        ) : (
          <div className="space-y-2">
            {teamMessages.map((msg) => {
              const badge = MESSAGE_TYPE_BADGE[msg.type] ?? {
                label: msg.type,
                className: 'border-zinc-700 bg-zinc-800 text-zinc-300',
              };
              const fromName = resolveActorName(msg.fromId);
              const toName = resolveActorName(msg.toId);

              return (
                <article
                  key={msg.id}
                  className="rounded-lg border border-zinc-800/80 bg-zinc-950/70 p-2.5 text-xs"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="truncate text-[11px] font-medium text-zinc-200">
                        {fromName} → {toName}
                      </span>
                    </div>
                    <span className="shrink-0 text-[10px] text-zinc-500">
                      {formatShortTime(msg.createdAt)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-zinc-300">
                    {msg.content}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
