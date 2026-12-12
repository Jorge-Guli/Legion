import { useMemo, useState } from 'react';
import {
  ACCOUNT_GROUP_LABEL,
  accountGroup,
  feedsFreeLlmApi,
  filterAccounts,
  isFreeLlmApiAccount,
  type AccountGroup,
  type AgentProfile,
  type AgentStatus,
} from '@legion/shared';
import { Pencil, RefreshCw, Search, Star, Trash2, UserPlus } from 'lucide-react';
import { accountKind, PROVIDER_LABEL, STATUS_DOT_CLASS, STATUS_LABEL } from '../../lib/accountsUi';
import { SHOW_LOCAL_ROUTERS, isVisibleAgent } from '../../lib/features';
import { useLegionStore } from '../../store/useLegionStore';
import { AccountInfoBlock } from '../AccountInfoBlock';

const GROUP_ORDER: AccountGroup[] = ['cli', 'free', 'api', 'custom'];
const STATUSES: AgentStatus[] = ['ready', 'working', 'rate_limited', 'error'];

const selectClass =
  'rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none';

/** Configuración → Cuentas: tabla con búsqueda y filtros, pensada para muchas cuentas. */
export function AccountsPanel({
  onOpenAddAgent,
  onOpenEditAgent,
}: {
  onOpenAddAgent: () => void;
  onOpenEditAgent: (agent: AgentProfile) => void;
}) {
  const allAgents = useLegionStore((s) => s.agents);
  const clis = useLegionStore((s) => s.clis);
  const refreshCliModels = useLegionStore((s) => s.refreshCliModels);
  const deleteAgent = useLegionStore((s) => s.deleteAgent);
  const toggleFavorite = useLegionStore((s) => s.toggleFavorite);
  const openSettings = useLegionStore((s) => s.openSettings);

  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<AccountGroup | ''>('');
  const [status, setStatus] = useState<AgentStatus | ''>('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const agents = useMemo(() => allAgents.filter(isVisibleAgent), [allAgents]);
  const rows = useMemo(
    () =>
      filterAccounts(agents, query)
        .filter((a) => !group || accountGroup(a) === group)
        .filter((a) => !status || a.status === status)
        .filter((a) => !onlyFavorites || a.favorite)
        .sort(
          (a, b) =>
            GROUP_ORDER.indexOf(accountGroup(a)) - GROUP_ORDER.indexOf(accountGroup(b)) ||
            a.name.localeCompare(b.name, 'es')
        ),
    [agents, query, group, status, onlyFavorites]
  );
  const selected = rows.find((a) => a.id === selectedId) ?? null;

  const remove = async (agent: AgentProfile) => {
    if (!window.confirm(`¿Eliminar la cuenta "${agent.name}"?`)) return;
    setDeletingId(agent.id);
    try {
      await deleteAgent(agent.id);
      if (selectedId === agent.id) setSelectedId(null);
    } catch {
      // El error se muestra en la barra de errores.
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* CLIs detectados y modelos */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-zinc-500">CLIs detectados:</span>
        {/* opencode ya no lo usa Legion; Qwen Code viene incluido y corre las cuentas de API. */}
        {clis
          .filter((cli) => cli.provider !== 'opencode' && (SHOW_LOCAL_ROUTERS || cli.provider !== 'qwen'))
          .map((cli) => (
            <span
              key={cli.provider}
              title={`${PROVIDER_LABEL[cli.provider]}: ${cli.installed ? `instalado (${cli.version ?? 'ok'})` : 'no detectado'}`}
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                cli.installed ? 'border-zinc-700/80 bg-zinc-900 text-zinc-300' : 'border-zinc-800/60 bg-zinc-950 text-zinc-600'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${cli.installed ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
              {cli.provider === 'antigravity' ? 'agy' : cli.provider}
            </span>
          ))}
        <button
          type="button"
          onClick={() => void refreshCliModels()}
          title="Actualizar modelos disponibles de los CLIs"
          className="ml-2 inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
        >
          <RefreshCw className="h-3 w-3" />
          Actualizar modelos
        </button>
      </div>

      {/* Búsqueda y filtros */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1">
          <Search className="h-3.5 w-3.5 text-zinc-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar cuenta…"
            aria-label="Buscar cuenta"
            className="w-48 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
        </div>
        <select aria-label="Tipo" value={group} onChange={(e) => setGroup(e.target.value as AccountGroup | '')} className={selectClass}>
          <option value="">Todos los tipos</option>
          {GROUP_ORDER.map((g) => (
            <option key={g} value={g}>
              {ACCOUNT_GROUP_LABEL[g]}
            </option>
          ))}
        </select>
        <select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as AgentStatus | '')} className={selectClass}>
          <option value="">Todos los estados</option>
          {STATUSES.map((st) => (
            <option key={st} value={st}>
              {STATUS_LABEL[st]}
            </option>
          ))}
        </select>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
          <input type="checkbox" checked={onlyFavorites} onChange={(e) => setOnlyFavorites(e.target.checked)} />
          Solo favoritas
        </label>
        <span className="text-[11px] text-zinc-500">
          {rows.length} de {agents.length} cuentas
        </span>
        <button
          type="button"
          onClick={onOpenAddAgent}
          className="ml-auto inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
        >
          <UserPlus className="h-3.5 w-3.5 text-emerald-400" />
          Agregar cuenta
        </button>
      </div>

      {/* Tabla */}
      <div className="overflow-hidden rounded-lg border border-zinc-800">
        <table className="w-full text-left text-xs">
          <thead className="bg-zinc-900/80 text-[10px] uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="w-8 px-2 py-2" aria-label="Favorita" />
              <th className="px-2 py-2">Nombre</th>
              <th className="px-2 py-2">Tipo</th>
              <th className="px-2 py-2">Estado</th>
              <th className="px-2 py-2" title="Le pasa su clave (o su endpoint) a la cuenta Gratis">
                Alimenta a Gratis
              </th>
              <th className="px-2 py-2">Modelo</th>
              <th className="w-20 px-2 py-2" aria-label="Acciones" />
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/70">
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-4 text-center text-zinc-500">
                  Ninguna cuenta coincide con los filtros.
                </td>
              </tr>
            )}
            {rows.map((a) => {
              const builtIn = isFreeLlmApiAccount(a);
              return (
                <tr
                  key={a.id}
                  onClick={() => setSelectedId(a.id === selectedId ? null : a.id)}
                  className={`cursor-pointer ${a.id === selectedId ? 'bg-zinc-800/60' : 'hover:bg-zinc-900/60'}`}
                >
                  <td className="px-2 py-1.5">
                    <button
                      type="button"
                      title={a.favorite ? 'Quitar de favoritas' : 'Marcar como favorita'}
                      aria-label={a.favorite ? `Quitar ${a.name} de favoritas` : `Marcar ${a.name} como favorita`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleFavorite(a.id);
                      }}
                      className="rounded p-0.5 text-zinc-500 hover:text-amber-300"
                    >
                      <Star className={`h-3.5 w-3.5 ${a.favorite ? 'fill-amber-300 text-amber-300' : ''}`} />
                    </button>
                  </td>
                  <td className="max-w-56 truncate px-2 py-1.5 font-medium text-zinc-100">{a.name}</td>
                  <td className="px-2 py-1.5 text-zinc-400">{accountKind(a)}</td>
                  <td className="px-2 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-zinc-300">
                      <span className={`h-2 w-2 rounded-full ${STATUS_DOT_CLASS[a.status]}`} />
                      {STATUS_LABEL[a.status]}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-zinc-400">{feedsFreeLlmApi(a) ? 'sí' : ''}</td>
                  <td className="max-w-48 truncate px-2 py-1.5 font-mono text-[11px] text-zinc-400">{a.model}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      {builtIn ? (
                        <button
                          type="button"
                          onClick={() => openSettings('freellmapi')}
                          title="Viene con Legion: no se puede borrar ni renombrar. Configurar la cuenta Gratis"
                          aria-label="Configurar la cuenta Gratis"
                          className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-300 transition hover:bg-zinc-800"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={deletingId === a.id}
                            onClick={() => onOpenEditAgent(a)}
                            title={`Editar ${a.name}`}
                            aria-label={`Editar ${a.name}`}
                            className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === a.id}
                            onClick={() => void remove(a)}
                            title={`Eliminar ${a.name}`}
                            aria-label={`Eliminar ${a.name}`}
                            className="rounded border border-zinc-700/80 bg-zinc-950 p-1 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-30"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Detalle de la cuenta seleccionada */}
      {selected && (
        <section className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3.5">
          <h3 className="text-xs font-semibold text-zinc-100">{selected.name}</h3>
          {isFreeLlmApiAccount(selected) ? (
            <p className="text-[11px] text-zinc-400">
              Viene con Legion y junta las capas gratis de tus cuentas de agregador. Se configura en la sección FreeLLMAPI.
            </p>
          ) : (
            <AccountInfoBlock agent={selected} />
          )}
          {selected.configDir && (
            <p title={selected.configDir} className="truncate font-mono text-[11px] text-zinc-500">
              Perfil: {selected.configDir}
            </p>
          )}
          {selected.baseUrl && !isFreeLlmApiAccount(selected) && (
            <p title={selected.baseUrl} className="truncate font-mono text-[11px] text-zinc-500">
              Endpoint: {selected.baseUrl}
            </p>
          )}
          {selected.lastError && (
            <p className="rounded border border-orange-500/30 bg-orange-950/30 px-2 py-1 text-[11px] text-orange-200">
              {selected.lastError}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
