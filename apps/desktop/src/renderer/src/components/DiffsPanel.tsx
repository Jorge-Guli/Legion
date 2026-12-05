import { useState } from 'react';
import type { WorktreeDiff } from '@legion/shared';
import {
  Check,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitMerge,
  Loader2,
  MessageSquareWarning,
  RefreshCw,
} from 'lucide-react';
import { useLegionStore } from '../store/useLegionStore';

function renderDiffLine(line: string, index: number) {
  let lineClass = 'text-zinc-300';
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) {
    lineClass = 'font-semibold text-zinc-400';
  } else if (line.startsWith('@@')) {
    lineClass = 'bg-sky-950/40 text-sky-300';
  } else if (line.startsWith('+')) {
    lineClass = 'bg-emerald-950/35 text-emerald-300';
  } else if (line.startsWith('-')) {
    lineClass = 'bg-rose-950/35 text-rose-300';
  }

  return (
    <div key={index} className={`px-2 leading-5 ${lineClass}`}>
      {line || ' '}
    </div>
  );
}

export function DiffsPanel() {
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const diffs = useLegionStore((s) => s.diffs);
  const mergeDev = useLegionStore((s) => s.mergeDev);
  const dispatchDev = useLegionStore((s) => s.dispatchDev);
  const refreshDiffs = useLegionStore((s) => s.refreshDiffs);

  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    if (!activeWorkspaceId || refreshing) return;
    setRefreshing(true);
    try {
      await refreshDiffs();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-3 py-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Worktrees y Diffs ({diffs.length})
        </span>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={!activeWorkspaceId || refreshing}
          className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40"
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Actualizar</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {!activeWorkspaceId ? (
          <p className="text-xs text-zinc-500">
            Selecciona un workspace para inspeccionar worktrees de Devs.
          </p>
        ) : diffs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-900/30 p-4 text-center text-xs text-zinc-500">
            Aún no hay worktrees activos. Despacha una tarea a un Dev para crear su
            rama aislada.
          </div>
        ) : (
          diffs.map((diff) => (
            <WorktreeDiffCard
              key={diff.agentId}
              diff={diff}
              onMerge={mergeDev}
              onRequestFix={(agentId, prompt) => dispatchDev(agentId, prompt)}
            />
          ))
        )}
      </div>
    </div>
  );
}

interface WorktreeDiffCardProps {
  diff: WorktreeDiff;
  onMerge: (agentId: string) => Promise<{ merged: boolean; message: string }>;
  onRequestFix: (agentId: string, prompt: string) => Promise<void>;
}

function WorktreeDiffCard({ diff, onMerge, onRequestFix }: WorktreeDiffCardProps) {
  const [merging, setMerging] = useState(false);
  const [mergeFeedback, setMergeFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [showFixBox, setShowFixBox] = useState(false);
  const [fixPrompt, setFixPrompt] = useState('');
  const [sendingFix, setSendingFix] = useState(false);

  const handleMerge = async () => {
    if (merging) return;
    setMerging(true);
    setMergeFeedback(null);
    try {
      const res = await onMerge(diff.agentId);
      setMergeFeedback({ ok: res.merged, text: res.message });
    } finally {
      setMerging(false);
    }
  };

  const handleSendFix = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = fixPrompt.trim();
    if (!trimmed || sendingFix) return;
    setSendingFix(true);
    try {
      await onRequestFix(diff.agentId, trimmed);
      setFixPrompt('');
      setShowFixBox(false);
    } catch {
      // Error surfaced via store.error banner
    } finally {
      setSendingFix(false);
    }
  };

  const handleOpenEditor = (editor: 'code' | 'agy' | 'explorer') => {
    void window.legion?.openInEditor?.(diff.worktreePath, editor);
  };

  const diffLines = diff.diffText ? diff.diffText.split(/\r?\n/) : [];

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-xs font-semibold text-zinc-100">
              {diff.agentName}
            </span>
            <span
              className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                diff.hasChanges
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-zinc-700 bg-zinc-800 text-zinc-400'
              }`}
            >
              {diff.hasChanges ? 'Con cambios' : 'Sin cambios'}
            </span>
          </div>

          <div className="mt-1 flex items-center gap-1.5 font-mono text-[10px] text-sky-300">
            <GitBranch className="h-3 w-3 shrink-0" />
            <span className="truncate">{diff.branchName ?? 'workspace directo'}</span>
          </div>
          <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
            {diff.worktreePath}
          </p>
        </div>
      </div>

      {/* Changed files */}
      {diff.statusLines.length > 0 && (
        <div className="mt-2.5 rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-2">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Archivos modificados ({diff.statusLines.length})
          </p>
          <ul className="space-y-0.5 font-mono text-[11px] text-zinc-300">
            {diff.statusLines.map((line, idx) => (
              <li key={idx} className="truncate">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Unified Diff */}
      {diffLines.length > 0 && (
        <pre className="mt-2.5 max-h-64 overflow-auto rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 font-mono text-[11px]">
          {diffLines.map((line, i) => renderDiffLine(line, i))}
        </pre>
      )}

      {/* Merge feedback */}
      {mergeFeedback && (
        <div
          className={`mt-2.5 flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] ${
            mergeFeedback.ok
              ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/30 text-rose-200'
          }`}
        >
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>{mergeFeedback.text}</span>
        </div>
      )}

      {/* Actions */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={!diff.hasChanges || merging}
          onClick={() => void handleMerge()}
          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {merging ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <GitMerge className="h-3.5 w-3.5" />
          )}
          <span>Aprobar y Mergear</span>
        </button>

        <button
          type="button"
          onClick={() => setShowFixBox((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800"
        >
          <MessageSquareWarning className="h-3.5 w-3.5 text-amber-400" />
          <span>Pedir corrección</span>
        </button>

        <button
          type="button"
          onClick={() => handleOpenEditor('code')}
          title="Abrir worktree en VS Code"
          className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-zinc-800"
        >
          <ExternalLink className="h-3.5 w-3.5 text-sky-400" />
          <span>Abrir en Editor</span>
        </button>

        <button
          type="button"
          onClick={() => handleOpenEditor('agy')}
          title="Abrir en Antigravity"
          className="rounded-md border border-zinc-800 bg-zinc-900/70 px-2 py-1.5 text-[10px] font-medium text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
        >
          agy
        </button>

        <button
          type="button"
          onClick={() => handleOpenEditor('explorer')}
          title="Abrir carpeta en el Explorador"
          className="rounded-md border border-zinc-800 bg-zinc-900/70 p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Inline correction prompt */}
      {showFixBox && (
        <form onSubmit={(e) => void handleSendFix(e)} className="mt-2.5 space-y-1.5">
          <textarea
            rows={2}
            value={fixPrompt}
            onChange={(e) => setFixPrompt(e.target.value)}
            placeholder="Describe la corrección (reutiliza la sesión --resume de este Dev)..."
            className="w-full resize-none rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setShowFixBox(false)}
              className="rounded px-2 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!fixPrompt.trim() || sendingFix}
              className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-500 disabled:opacity-40"
            >
              {sendingFix && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Enviar corrección</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
