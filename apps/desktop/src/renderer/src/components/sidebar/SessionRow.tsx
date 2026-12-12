import { Loader2, X } from 'lucide-react';
import type { ChatSession } from '@legion/shared';

/** Fila de una sesión en el panel izquierdo. Clic abre, doble clic renombra, ✕ borra. */
export function SessionRow({
  session,
  active,
  busy,
  pending,
  onSelect,
  onRename,
  onDelete,
}: {
  session: ChatSession;
  active: boolean;
  busy: boolean;
  /** Espera una respuesta tuya (aprobación pendiente). */
  pending: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={`group flex items-center rounded-md text-xs transition ${
        active ? 'bg-zinc-800 text-zinc-100 ring-1 ring-zinc-600' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={() => {
          const title = window.prompt('Nombre de la sesión', session.title);
          if (title && title.trim()) onRename(title.trim());
        }}
        title="Doble clic para renombrar"
        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-2 pr-1 text-left"
      >
        {busy ? (
          <Loader2 aria-label="Trabajando" className="h-3 w-3 shrink-0 animate-spin text-indigo-300" />
        ) : (
          <span className="h-3 w-3 shrink-0" />
        )}
        <span className="truncate">{session.title}</span>
        {pending && (
          <span aria-label="Espera tu respuesta" title="Espera tu respuesta" className="ml-auto h-2 w-2 shrink-0 rounded-full bg-amber-400" />
        )}
      </button>
      {!busy && (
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
