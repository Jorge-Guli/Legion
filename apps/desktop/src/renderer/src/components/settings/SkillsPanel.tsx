import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useLegionStore } from '../../store/useLegionStore';

type SkillList = Array<{ name: string; description: string }>;

/** Configuración → Skills: las del proyecto seleccionado y las instaladas que se le pueden sumar. */
export function SkillsPanel() {
  const activeWorkspaceId = useLegionStore((s) => s.activeWorkspaceId);
  const workspace = useLegionStore((s) => s.workspaces.find((w) => w.id === s.activeWorkspaceId) ?? null);
  const [skills, setSkills] = useState<{ project: SkillList; available: SkillList }>({ project: [], available: [] });

  const reload = async (workspaceId: string | null) => {
    if (!workspaceId) {
      setSkills({ project: [], available: [] });
      return;
    }
    try {
      setSkills(await api.getSkills(workspaceId));
    } catch {
      setSkills({ project: [], available: [] });
    }
  };

  useEffect(() => {
    void reload(activeWorkspaceId);
  }, [activeWorkspaceId]);

  const install = async (name: string) => {
    if (!activeWorkspaceId || !name) return;
    try {
      await api.installSkill(activeWorkspaceId, name);
    } finally {
      await reload(activeWorkspaceId);
    }
  };

  if (!workspace) {
    return <p className="text-xs text-zinc-500">Elegí un proyecto para ver sus skills.</p>;
  }

  return (
    <div className="max-w-3xl space-y-3">
      <h2 className="text-sm font-semibold text-zinc-100">
        Skills de {workspace.name} <span className="text-zinc-500">({skills.project.length})</span>
      </h2>
      {skills.project.length === 0 ? (
        <p className="text-xs text-zinc-500">
          Ninguna. Claude Code carga las skills de la carpeta .claude/skills del proyecto.
        </p>
      ) : (
        <ul className="space-y-1">
          {skills.project.map((sk) => (
            <li key={sk.name} className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2">
              <span className="font-mono text-xs text-emerald-300">{sk.name}</span>
              {sk.description && <p className="mt-0.5 text-[11px] text-zinc-400">{sk.description}</p>}
            </li>
          ))}
        </ul>
      )}
      {skills.available.length > 0 && (
        <select
          aria-label="Agregar skill al proyecto"
          value=""
          onChange={(e) => void install(e.target.value)}
          className="w-full max-w-sm rounded border border-zinc-700/80 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
        >
          <option value="">+ Agregar skill instalada…</option>
          {skills.available.map((sk) => (
            <option key={sk.name} value={sk.name}>
              {sk.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
