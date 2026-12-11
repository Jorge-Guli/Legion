import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import type { CliCommand } from '@legion/shared';
import type { CommandCatalog } from '../adapters/types.js';

const MAX_DEPTH = 6;
const SKIP_DIRS = new Set(['node_modules', '.git']);

function frontmatter(text: string): Record<string, string> {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const out: Record<string, string> = {};
  if (!match) return out;
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

function describe(text: string): { name?: string; description: string } {
  const fm = frontmatter(text);
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---/, '');
  const firstLine = body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? '';
  return { name: fm.name || undefined, description: (fm.description || firstLine).slice(0, 200) };
}

function safeRead(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Busca carpetas con SKILL.md (también dentro de plugins). */
function scanSkills(root: string, depth = 0, out: CliCommand[] = []): CliCommand[] {
  if (depth > MAX_DEPTH || !isDir(root)) return out;
  const skillFile = join(root, 'SKILL.md');
  if (depth > 0 && existsSync(skillFile)) {
    const info = describe(safeRead(skillFile));
    out.push({ name: info.name || basename(root), description: info.description, source: 'skill' });
    return out;
  }
  for (const entry of listDir(root)) {
    if (SKIP_DIRS.has(entry)) continue;
    scanSkills(join(root, entry), depth + 1, out);
  }
  return out;
}

/** Archivos .md de comandos; `sub/x.md` queda como `sub:x`. */
function scanCommands(root: string, dir = root, depth = 0, out: CliCommand[] = []): CliCommand[] {
  if (depth > MAX_DEPTH) return out;
  for (const entry of listDir(dir)) {
    const full = join(dir, entry);
    if (isDir(full)) {
      if (!SKIP_DIRS.has(entry)) scanCommands(root, full, depth + 1, out);
    } else if (entry.endsWith('.md')) {
      const name = relative(root, full).slice(0, -3).split(sep).join(':');
      out.push({ name, description: describe(safeRead(full)).description, source: 'command' });
    }
  }
  return out;
}

/**
 * Lista los comandos con barra del CLI de una cuenta para un proyecto: built-ins declarados por el
 * adaptador + lo que el usuario tiene instalado (skills, comandos, workflows, plugins).
 * Los del proyecto ganan sobre los globales con el mismo nombre.
 */
export function listCliCommands(catalog: CommandCatalog | undefined, workspacePath: string, home = homedir()): CliCommand[] {
  if (!catalog) return [];
  const byName = new Map<string, CliCommand>();
  const dirs = [...catalog.dirs].sort((a, b) => (a.base === b.base ? 0 : a.base === 'workspace' ? -1 : 1));
  for (const d of dirs) {
    const root = join(d.base === 'home' ? home : workspacePath, d.path);
    const found = d.kind === 'skills' ? scanSkills(root) : scanCommands(root);
    for (const cmd of found) if (!byName.has(cmd.name)) byName.set(cmd.name, cmd);
  }
  for (const b of catalog.builtins ?? []) {
    if (!byName.has(b.name)) byName.set(b.name, { ...b, source: 'builtin' });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}
