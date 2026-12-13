import { useState } from 'react';
import { Loader2, Pencil, X } from 'lucide-react';
import { ACTIVE_CHILD_STATUSES, type ChatSession } from '@legion/shared';
import { CHILD_STATUS_LABEL } from '../../lib/childStatus';

/** Fila de una sesión en el panel izquierdo. Clic abre, doble clic (o el lápiz) renombra, ✕ borra. */
export function SessionRow({
  session,
  active,
  busy,
  pending,
  child = false,
  onSelect,
  onRename,
  onDelete,
}: {
  session: ChatSession;
  active: boolean;
  busy: boolean;
  /** Espera una respuesta tuya (aprobación pendiente). */
  pending: boolean;
  /** Se dibuja sangrada debajo de su sesión principal. */
  child?: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}) {
  const childStatus = session.childStatus;
  const waiting = pending || childStatus === 'esperando';
  // Una hija activa tiene el lugar de escritura del proyecto y le debe un aviso a la principal: primero se detiene.
  const activeChild = childStatus !== null && ACTIVE_CHILD_STATUSES.includes(childStatus);
  // Electron no implementa window.prompt: el nombre se edita en la misma fila.
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const startEditing = () => {
    setDraft(session.title);
    setEditing(true);
  };
  const finishEditing = (save: boolean) => {
    setEditing(false);
    const title = draft.trim().slice(0, 120);
    if (save && title && title !== session.title) onRename(title);
  };

  if (editing) {
    return (
      <div className={`flex items-center rounded-md bg-zinc-800 ring-1 ring-indigo-500/60 ${child ? 'ml-4' : ''}`}>
        <span className="ml-2 h-3 w-3 shrink-0" />
        <input
          autoFocus
          aria-label="Nombre de la sesión"
          value={draft}
          maxLength={120}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') finishEditing(true);
            else if (e.key === 'Escape') finishEditing(false);
          }}
          onBlur={() => finishEditing(true)}
          className="min-w-0 flex-1 bg-transparent py-1 pl-1.5 pr-2 text-xs text-zinc-100 outline-none"
        />
      </div>
    );
  }

  return (
    <div
      className={`group flex items-center rounded-md text-xs transition ${child ? 'ml-4 ' : ''}${
        active ? 'bg-zinc-800 text-zinc-100 ring-1 ring-zinc-600' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={startEditing}
        title="Doble clic para renombrar"
        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-2 pr-1 text-left"
      >
        {busy || childStatus === 'corriendo' ? (
          <Loader2 aria-label="Trabajando" className="h-3 w-3 shrink-0 animate-spin text-indigo-300" />
        ) : (
          <span className="h-3 w-3 shrink-0" />
        )}
        <span className="truncate">{session.title}</span>
        {childStatus && (
          <span
            className={`ml-auto shrink-0 rounded px-1 text-[9px] ${
              childStatus === 'error' || childStatus === 'limite' ? 'text-rose-300' : 'text-zinc-500'
            }`}
          >
            {CHILD_STATUS_LABEL[childStatus]}
          </span>
        )}
        {waiting && (
          <span
            aria-label="Espera tu respuesta"
            title="Espera tu respuesta"
            className={`h-2 w-2 shrink-0 rounded-full bg-amber-400 ${childStatus ? '' : 'ml-auto'}`}
          />
        )}
      </button>
      <button
        type="button"
        aria-label="Renombrar sesión"
        title="Renombrar"
        onClick={startEditing}
        className="hidden rounded p-0.5 text-zinc-500 hover:text-zinc-200 group-hover:block"
      >
        <Pencil className="h-3 w-3" />
      </button>
      {!busy && activeChild && (
        <button
          type="button"
          aria-label="Borrar sesión"
          disabled
          title="La sesión hija está trabajando; detenela antes de borrarla."
          className="mr-1 hidden cursor-not-allowed rounded p-0.5 text-zinc-700 group-hover:block"
        >
          <X className="h-3 w-3" />
        </button>
      )}
      {!busy && !activeChild && (
        <button
          type="button"
          aria-label="Borrar sesión"
          onClick={() => {
            if (window.confirm(`¿Borrar la sesión "${session.title}" y sus mensajes?`)) onDelete();
          }}
          className="mr-1 hidden rounded p-0.5 text-zinc-500 hover:text-rose-300 group-hover:block"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
