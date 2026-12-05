import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockAdapter } from '../adapters/mock.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { openDatabase } from '../db/database.js';
import { LegionRepository } from '../db/repositories.js';
import { FileLockService } from '../services/file-lock-service.js';
import { HandoffEngine } from '../services/handoff-engine.js';
import { TeamOrchestrator } from '../services/team-orchestrator.js';
import { WorkspaceManager } from '../services/workspace-manager.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('WorkspaceManager', () => {
  it('supports git worktrees, exclude file, diff preview, and clean merge', () => {
    const repoDir = makeTempDir('legion-git-');
    spawnSync('git', ['init', '-b', 'main'], { cwd: repoDir, windowsHide: true });
    spawnSync('git', ['config', 'user.email', 'test@legion.local'], { cwd: repoDir, windowsHide: true });
    spawnSync('git', ['config', 'user.name', 'Legion Test'], { cwd: repoDir, windowsHide: true });
    writeFileSync(join(repoDir, 'README.md'), '# Initial\n', 'utf8');
    spawnSync('git', ['add', '.'], { cwd: repoDir, windowsHide: true });
    spawnSync('git', ['commit', '-m', 'init'], { cwd: repoDir, windowsHide: true });

    const manager = new WorkspaceManager();
    expect(manager.detectMode(repoDir)).toBe('git');

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'test-git', path: repoDir, mode: 'git', defaultBranch: 'main' });

    const wt = manager.ensureWorktree(ws, 'claude-dev-1');
    expect(wt.branchName).toBe('legion/claude-dev-1');
    expect(existsSync(wt.workingDir)).toBe(true);

    const excludeContent = readFileSync(join(repoDir, '.git', 'info', 'exclude'), 'utf8');
    expect(excludeContent).toContain('.legion-wt/');

    // Make change inside worktree
    writeFileSync(join(wt.workingDir, 'feature.ts'), 'export const ok = true;\n', 'utf8');
    const diff = manager.getDiff(wt.workingDir, 'claude-dev-1', 'Claude 1', wt.branchName, 'git');
    expect(diff.hasChanges).toBe(true);
    expect(diff.diffText).toContain('feature.ts');

    // Merge back to main
    const merged = manager.mergeWorktree(ws, wt.workingDir, wt.branchName!);
    expect(merged.merged).toBe(true);
    expect(existsSync(join(repoDir, 'feature.ts'))).toBe(true);

    db.close();
  });

  it('supports non-git folder mode for research/Markdown workspaces', () => {
    const folderDir = makeTempDir('legion-folder-');
    writeFileSync(join(folderDir, 'research.md'), '# Investigation\n', 'utf8');

    const manager = new WorkspaceManager();
    expect(manager.detectMode(folderDir)).toBe('folder');

    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const ws = repo.createWorkspace({ name: 'research', path: folderDir, mode: 'folder' });
    const wt = manager.ensureWorktree(ws, 'gemini-1');
    expect(wt.workingDir).toBe(folderDir);
    expect(wt.branchName).toBeNull();

    db.close();
  });

  it('auto-creates non-existent nested workspace directories instead of throwing', () => {
    const parentDir = makeTempDir('legion-autocreate-');
    const nestedPath = join(parentDir, 'nuevo-proyecto', 'subcarpeta');
    expect(existsSync(nestedPath)).toBe(false);

    const manager = new WorkspaceManager();
    expect(manager.detectMode(nestedPath)).toBe('folder');
    expect(existsSync(nestedPath)).toBe(true);

    const anotherMissing = join(parentDir, 'via-orchestrator', 'app');
    const db = openDatabase(':memory:');
    const repo = new LegionRepository(db);
    const orchestrator = new TeamOrchestrator(
      repo,
      new AdapterRegistry({ mock: new MockAdapter() }),
      manager,
      new FileLockService(repo),
      new HandoffEngine(repo, manager),
      { dataDir: parentDir, mcpUrl: 'http://127.0.0.1:4780/mcp' }
    );

    const ws = orchestrator.createWorkspace({ path: anotherMissing, name: 'Auto Created' });
    expect(existsSync(anotherMissing)).toBe(true);
    expect(ws.mode).toBe('folder');
    expect(ws.name).toBe('Auto Created');

    db.close();
  });
});
