import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface SkillInfo {
  name: string;
  description: string;
}

const SKILL_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

function readDescription(skillDir: string): string {
  try {
    const text = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const front = match ? match[1] : '';
    const desc = front.match(/^description:\s*(.+)$/m);
    return desc ? desc[1].trim().replace(/^["']|["']$/g, '').slice(0, 300) : '';
  } catch {
    return '';
  }
}

export function listSkillsIn(skillsRoot: string): SkillInfo[] {
  if (!existsSync(skillsRoot)) return [];
  const out: SkillInfo[] = [];
  for (const entry of readdirSync(skillsRoot)) {
    const dir = join(skillsRoot, entry);
    try {
      if (statSync(dir).isDirectory() && existsSync(join(dir, 'SKILL.md'))) {
        out.push({ name: entry, description: readDescription(dir) });
      }
    } catch {
      // entrada ilegible: se ignora
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Skills por proyecto: viven en `<proyecto>/.claude/skills` (Claude Code las carga solo desde ahí).
 * Las "disponibles" son las instaladas globalmente en el perfil del usuario.
 */
export class SkillsService {
  constructor(private readonly globalRoot: string = join(homedir(), '.claude', 'skills')) {}

  list(projectPath: string): { project: SkillInfo[]; available: SkillInfo[] } {
    const project = listSkillsIn(join(projectPath, '.claude', 'skills'));
    const have = new Set(project.map((s) => s.name));
    const available = listSkillsIn(this.globalRoot).filter((s) => !have.has(s.name));
    return { project, available };
  }

  install(projectPath: string, name: string): SkillInfo {
    if (!SKILL_NAME_REGEX.test(name)) throw new Error(`Invalid skill name: ${name}`);
    const source = join(this.globalRoot, name);
    if (!existsSync(join(source, 'SKILL.md'))) throw new Error(`Skill not found: ${name}`);
    const targetRoot = join(projectPath, '.claude', 'skills');
    mkdirSync(targetRoot, { recursive: true });
    cpSync(source, join(targetRoot, name), { recursive: true });
    return { name, description: readDescription(source) };
  }
}
