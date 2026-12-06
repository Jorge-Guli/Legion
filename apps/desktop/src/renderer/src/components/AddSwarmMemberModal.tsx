import { useMemo, useState } from 'react';
import type { SwarmMemberRole, SwarmWorkspaceMode } from '@legion/shared';
import { Loader2, Users, X } from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';
import { isVisibleAgent } from '../lib/features';

interface AddSwarmMemberModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const NAME_REGEX = /^[a-z0-9][a-z0-9_-]{0,23}$/;

export function AddSwarmMemberModal({ isOpen, onClose }: AddSwarmMemberModalProps) {
  const allAgents = useLegionStore((s) => s.agents);
  const agents = useMemo(() => allAgents.filter(isVisibleAgent), [allAgents]);
  const specialists = useLegionStore((s) => s.specialists);
  const swarmChannels = useLegionStore((s) => s.swarmChannels);
  const addSwarmMember = useLegionStore((s) => s.addSwarmMember);

  const [importedSpecialistId, setImportedSpecialistId] = useState('');
  const [name, setName] = useState('');
  const [agentId, setAgentId] = useState('');
  const [role, setRole] = useState<SwarmMemberRole>('worker');
  const [workspaceMode, setWorkspaceMode] = useState<SwarmWorkspaceMode>('inherit');
  const [modelOverride, setModelOverride] = useState('');
  const [channelsText, setChannelsText] = useState('main');
  const [brief, setBrief] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const effectiveAgentId = agentId || agents[0]?.id || '';

  const handleImportSpecialist = (specialistId: string) => {
    setImportedSpecialistId(specialistId);
    const sp = specialists.find((s) => s.id === specialistId);
    if (!sp) return;
    setName(sp.slug);
    setAgentId(sp.accountId);
    setModelOverride(sp.modelOverride ?? '');
    setWorkspaceMode(sp.useWorktree ? 'worktree' : 'inherit');
    setRole(
      sp.isPrimary || sp.slug === 'arquitecto'
        ? 'coordinator'
        : sp.slug === 'qa' || sp.slug === 'reviewer'
          ? 'verifier'
          : 'worker'
    );
    setBrief(sp.systemPrompt);
    setLocalError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim().toLowerCase();
    if (!NAME_REGEX.test(cleanName) || cleanName === 'all' || cleanName === 'human') {
      setLocalError(
        'El nombre debe estar en minúsculas (a-z, 0-9, - o _, máx. 24 chars) y no ser "all" ni "human".'
      );
      return;
    }
    if (!effectiveAgentId) {
      setLocalError('Selecciona una cuenta de agente para vincular al worker.');
      return;
    }
    if (!brief.trim()) {
      setLocalError('Ingresa un brief inicial con lo que posee el worker.');
      return;
    }

    const channels = channelsText
      .split(',')
      .map((c) => c.trim().replace(/^#/, '').toLowerCase())
      .filter(Boolean);

    setLocalError(null);
    setSubmitting(true);
    try {
      await addSwarmMember({
        name: cleanName,
        agentId: effectiveAgentId,
        role,
        brief: brief.trim(),
        workspaceMode,
        channels: channels.length > 0 ? channels : ['main'],
        modelOverride: modelOverride.trim() || null,
      });
      setName('');
      setModelOverride('');
      setBrief('');
      setChannelsText('main');
      onClose();
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Agregar worker al Swarm"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Agregar miembro al Swarm
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal"
            className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 p-5">
          {localError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {localError}
            </div>
          )}

          {specialists.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Importar desde Mi Legión (opcional)
              </label>
              <select
                value={importedSpecialistId}
                onChange={(e) => handleImportSpecialist(e.target.value)}
                className="w-full rounded-lg border border-indigo-500/30 bg-indigo-950/20 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">-- Completar manualmente o elegir especialista --</option>
                {specialists.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    @{sp.slug} · {sp.name} ({sp.useWorktree ? 'worktree' : 'inherit'})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Nombre (@alias en minúsculas)
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase())}
                placeholder="ej. backend, verifier, ui-docs"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Rol en el Swarm
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as SwarmMemberRole)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="worker">Worker</option>
                <option value="coordinator">Coordinador</option>
                <option value="verifier">Verificador</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Cuenta / Agente vinculado
              </label>
              <select
                value={effectiveAgentId}
                onChange={(e) => setAgentId(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.provider})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Override de modelo (opcional)
              </label>
              <input
                type="text"
                value={modelOverride}
                onChange={(e) => setModelOverride(e.target.value)}
                placeholder="Dejar vacío para usar el de la cuenta"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Modo de Workspace
              </label>
              <select
                value={workspaceMode}
                onChange={(e) => setWorkspaceMode(e.target.value as SwarmWorkspaceMode)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="inherit">Compartido (inherit)</option>
                <option value="worktree">Worktree Git aislado</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Canales (separados por coma)
              </label>
              <input
                type="text"
                value={channelsText}
                onChange={(e) => setChannelsText(e.target.value)}
                placeholder={
                  swarmChannels.map((c) => c.name).join(', ') || 'main'
                }
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Brief / Asignación inicial
            </label>
            <textarea
              rows={3}
              required
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="Define qué archivos posee, qué no debe tocar y cuál es su criterio de terminado..."
              className="w-full resize-none rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-900"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || !effectiveAgentId}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Agregar al Swarm</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
