import { useEffect, useMemo, useRef, useState } from 'react';
import { ACCOUNT_GROUP_LABEL, filterAccounts, orderPickerAccounts, type AgentProfile } from '@legion/shared';
import { ChevronDown, Search, Star } from 'lucide-react';
import { accountKind, STATUS_DOT_CLASS, STATUS_LABEL } from '../lib/accountsUi';
import { useLegionStore } from '../store/useLegionStore';

interface Section {
  title: string;
  accounts: AgentProfile[];
}

/**
 * Selector de cuenta de la sesión: favoritas, recientes y el resto agrupado, con búsqueda y teclado.
 * Ninguna cuenta se oculta: con 100 cuentas, la búsqueda es la forma de llegar a cualquiera.
 */
export function AccountPicker({
  value,
  accounts,
  recentIds,
  onChange,
}: {
  value: string | null;
  accounts: AgentProfile[];
  recentIds: string[];
  onChange: (id: string) => void;
}) {
  const toggleFavorite = useLegionStore((s) => s.toggleFavorite);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const current = accounts.find((a) => a.id === value) ?? null;

  const sections: Section[] = useMemo(() => {
    if (query.trim()) {
      const found = [...filterAccounts(accounts, query)].sort((a, b) => a.name.localeCompare(b.name, 'es'));
      return [{ title: '', accounts: found }];
    }
    const ordered = orderPickerAccounts(accounts, recentIds);
    return [
      { title: 'Favoritas', accounts: ordered.favorites },
      { title: 'Recientes', accounts: ordered.recent },
      ...ordered.groups.map((g) => ({ title: ACCOUNT_GROUP_LABEL[g.group], accounts: g.accounts })),
    ].filter((s) => s.accounts.length > 0);
  }, [accounts, recentIds, query]);

  const flat = useMemo(() => sections.flatMap((s) => s.accounts), [sections]);

  useEffect(() => {
    setHighlight(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  const choose = (a: AgentProfile | undefined) => {
    if (!a) return;
    onChange(a.id);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => (flat.length ? (h + 1) % flat.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => (flat.length ? (h - 1 + flat.length) % flat.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(flat[highlight]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  let index = -1;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex max-w-72 items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-100 hover:border-zinc-600 focus:border-indigo-500 focus:outline-none"
      >
        {current ? (
          <>
            <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT_CLASS[current.status]}`} title={STATUS_LABEL[current.status]} />
            <span className="truncate">{current.name}</span>
            {!current.name.includes(accountKind(current)) && (
              <span className="shrink-0 text-zinc-500">{accountKind(current)}</span>
            )}
          </>
        ) : (
          <span className="text-zinc-400">Elegí una cuenta…</span>
        )}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-80 rounded-lg border border-zinc-700 bg-zinc-900 shadow-xl" onKeyDown={onKeyDown}>
          <div className="flex items-center gap-2 border-b border-zinc-800 px-2 py-1.5">
            <Search className="h-3.5 w-3.5 text-zinc-500" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar cuenta…"
              className="w-full bg-transparent text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            />
          </div>
          <div ref={listRef} role="listbox" className="max-h-80 overflow-y-auto py-1">
            {flat.length === 0 && <p className="px-3 py-2 text-zinc-500">Ninguna cuenta coincide</p>}
            {sections.map((section) => (
              <div key={section.title || 'resultados'}>
                {section.title && (
                  <p className="px-3 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{section.title}</p>
                )}
                {section.accounts.map((a) => {
                  index += 1;
                  const i = index;
                  const active = i === highlight;
                  return (
                    <div
                      key={`${section.title}-${a.id}`}
                      role="option"
                      aria-selected={a.id === value}
                      data-highlighted={active}
                      onMouseEnter={() => setHighlight(i)}
                      onClick={() => choose(a)}
                      className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 ${active ? 'bg-zinc-800' : ''} ${a.id === value ? 'text-indigo-300' : 'text-zinc-200'}`}
                    >
                      <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT_CLASS[a.status]}`} title={STATUS_LABEL[a.status]} />
                      <span className="min-w-0 flex-1 truncate">
                        {a.name}
                        {a.status === 'rate_limited' ? <span className="text-orange-400"> · sin cuota</span> : null}
                      </span>
                      <span className="shrink-0 text-[10px] text-zinc-500">{accountKind(a)}</span>
                      <button
                        type="button"
                        title={a.favorite ? 'Quitar de favoritas' : 'Marcar como favorita'}
                        aria-label={a.favorite ? `Quitar ${a.name} de favoritas` : `Marcar ${a.name} como favorita`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleFavorite(a.id);
                        }}
                        className="shrink-0 rounded p-0.5 text-zinc-500 hover:text-amber-300"
                      >
                        <Star className={`h-3.5 w-3.5 ${a.favorite ? 'fill-amber-300 text-amber-300' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
