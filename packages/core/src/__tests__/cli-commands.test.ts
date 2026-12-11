import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AntigravityAdapter } from '../adapters/antigravity.js';
import { ClaudeAdapter } from '../adapters/claude.js';
import { listCliCommands } from '../services/cli-commands.js';

function write(path: string, text: string) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

describe('listCliCommands', () => {
  const root = mkdtempSync(join(tmpdir(), 'legion-cmds-'));
  const home = join(root, 'home');
  const ws = join(root, 'ws');
  write(join(home, '.claude/skills/review/SKILL.md'), '---\nname: review\ndescription: Revisa el diff\n---\nbody');
  write(join(home, '.claude/plugins/cache/mkt/plug/1.0/skills/deploy/SKILL.md'), '---\ndescription: Despliega\n---');
  write(join(home, '.claude/commands/git/commit.md'), '# Hace un commit\n');
  write(join(ws, '.claude/skills/review/SKILL.md'), '---\ndescription: Revisión del proyecto\n---');
  write(join(ws, '.agents/skills/landing/SKILL.md'), '---\ndescription: Actualiza la landing\n---');

  it('lee skills, comandos y plugins de las carpetas que declara cada CLI', () => {
    const cmds = listCliCommands(new ClaudeAdapter().commandCatalog, ws, home);
    expect(cmds.map((c) => c.name)).toEqual(['deploy', 'git:commit', 'review']);
    expect(cmds.find((c) => c.name === 'review')?.description).toBe('Revisión del proyecto');
    expect(cmds.find((c) => c.name === 'git:commit')).toMatchObject({ source: 'command', description: 'Hace un commit' });
  });

  it('cambia según el CLI: Antigravity suma sus built-ins como /swarm', () => {
    const cmds = listCliCommands(new AntigravityAdapter().commandCatalog, ws, home);
    expect(cmds.find((c) => c.name === 'swarm')?.source).toBe('builtin');
    expect(cmds.find((c) => c.name === 'landing')?.source).toBe('skill');
    expect(cmds.some((c) => c.name === 'deploy')).toBe(false);
  });
});
