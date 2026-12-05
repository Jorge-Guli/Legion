import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Workspace, WorkspaceMode, WorktreeDiff } from '@legion/shared';

function runGit(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string; code: number } {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  return {
    ok: res.status === 0,
    stdout: (res.stdout ?? '').trim(),
    stderr: (res.stderr ?? '').trim(),
    code: res.status ?? 1,
  };
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48) || 'agent';
}

export class WorkspaceManager {
  detectMode(folderPath: string): WorkspaceMode {
    const abs = resolve(folderPath);
    if (!existsSync(abs)) {
      mkdirSync(abs, { recursive: true });
    }
    const res = runGit(abs, ['rev-parse', '--is-inside-work-tree']);
    return res.ok && res.stdout === 'true' ? 'git' : 'folder';
  }

  initGitRepo(folderPath: string): void {
    const abs = resolve(folderPath);
    if (!existsSync(abs)) {
      mkdirSync(abs, { recursive: true });
    }
    const isGit = runGit(abs, ['rev-parse', '--is-inside-work-tree']);
    if (!isGit.ok || isGit.stdout !== 'true') {
      runGit(abs, ['init']);
    }
  }

  detectDefaultBranch(repoPath: string): string {
    const symbolic = runGit(repoPath, ['symbolic-ref', '--short', 'HEAD']);
    if (symbolic.ok && symbolic.stdout) return symbolic.stdout;
    const rev = runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (rev.ok && rev.stdout && rev.stdout !== 'HEAD') return rev.stdout;
    return 'main';
  }

  prepareGitRepo(repoPath: string): void {
    runGit(repoPath, ['config', 'core.longpaths', 'true']);

    const excludePath = join(repoPath, '.git', 'info', 'exclude');
    if (existsSync(join(repoPath, '.git'))) {
      mkdirSync(join(repoPath, '.git', 'info'), { recursive: true });
      const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : '';
      if (!current.split(/\r?\n/).some((line) => line.trim() === '.legion-wt/' || line.trim() === '.legion-wt')) {
        const suffix = current.endsWith('\n') || current.length === 0 ? '' : '\n';
        writeFileSync(excludePath, `${current}${suffix}.legion-wt/\n`, 'utf8');
      }
    }
  }

  hasCommits(repoPath: string): boolean {
    const res = runGit(repoPath, ['rev-parse', '--verify', 'HEAD']);
    return res.ok;
  }

  ensureWorktree(
    workspace: Workspace,
    agentId: string
  ): { workingDir: string; branchName: string | null } {
    if (!existsSync(workspace.path)) {
      mkdirSync(workspace.path, { recursive: true });
    }
    if (workspace.mode === 'folder') {
      return { workingDir: workspace.path, branchName: null };
    }

    this.prepareGitRepo(workspace.path);
    if (!this.hasCommits(workspace.path)) {
      return { workingDir: workspace.path, branchName: null };
    }

    const safeAgent = sanitizeId(agentId);
    const branchName = `legion/${safeAgent}`;
    const wtPath = join(workspace.path, '.legion-wt', safeAgent);

    if (existsSync(wtPath)) {
      return { workingDir: wtPath, branchName };
    }

    mkdirSync(join(workspace.path, '.legion-wt'), { recursive: true });

    // Check if branch already exists
    const branchExists = runGit(workspace.path, ['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`]);
    const addArgs = branchExists.ok
      ? ['worktree', 'add', wtPath, branchName]
      : ['worktree', 'add', '-b', branchName, wtPath, 'HEAD'];

    const added = runGit(workspace.path, addArgs);
    if (!added.ok) {
      throw new Error(`Failed to create git worktree at ${wtPath}: ${added.stderr || added.stdout}`);
    }

    return { workingDir: wtPath, branchName };
  }

  getStatusSummary(workingDir: string, mode: WorkspaceMode): string {
    if (mode === 'folder') {
      return 'Folder workspace (non-git)';
    }
    const res = runGit(workingDir, ['status', '--short']);
    if (!res.ok) return 'git status unavailable';
    return res.stdout || 'clean';
  }

  getDiff(
    worktreePath: string,
    agentId: string,
    agentName: string,
    branchName: string | null,
    mode: WorkspaceMode
  ): WorktreeDiff {
    if (mode === 'folder' || !existsSync(worktreePath)) {
      return {
        agentId,
        agentName,
        branchName,
        worktreePath,
        statusLines: [],
        diffText: '',
        hasChanges: false,
      };
    }

    const status = runGit(worktreePath, ['status', '--porcelain']);
    const statusLines = status.ok && status.stdout ? status.stdout.split(/\r?\n/).filter(Boolean) : [];
    const diff = runGit(worktreePath, ['diff', 'HEAD']);
    const parts: string[] = [];
    if (diff.ok && diff.stdout) {
      parts.push(diff.stdout);
    }

    // Include untracked files preview
    const untracked = runGit(worktreePath, ['ls-files', '--others', '--exclude-standard']);
    if (untracked.ok && untracked.stdout) {
      for (const rel of untracked.stdout.split(/\r?\n/).filter(Boolean).slice(0, 10)) {
        const full = join(worktreePath, rel);
        try {
          const content = readFileSync(full, 'utf8').slice(0, 4000);
          parts.push(`--- /dev/null\n+++ b/${rel}\n${content.split(/\r?\n/).map((l) => `+${l}`).join('\n')}`);
        } catch {
          parts.push(`+++ b/${rel} (binary or unreadable)`);
        }
      }
    }

    const diffText = parts.join('\n\n').trim();
    return {
      agentId,
      agentName,
      branchName,
      worktreePath,
      statusLines,
      diffText,
      hasChanges: statusLines.length > 0 || diffText.length > 0,
    };
  }

  mergeWorktree(
    workspace: Workspace,
    worktreePath: string,
    branchName: string
  ): { merged: boolean; message: string; conflictedFiles: string[] } {
    if (workspace.mode !== 'git') {
      return { merged: false, message: 'Workspace is not a git repository', conflictedFiles: [] };
    }

    // Commit any uncommitted work in the dev worktree before merging its branch
    const status = runGit(worktreePath, ['status', '--porcelain']);
    if (status.ok && status.stdout) {
      runGit(worktreePath, ['add', '-A']);
      const commitRes = runGit(worktreePath, ['commit', '-m', `legion(${branchName}): snapshot worktree changes`]);
      if (!commitRes.ok && !/nothing to commit/i.test(commitRes.stdout + commitRes.stderr)) {
        return {
          merged: false,
          message: `Failed to commit worktree changes: ${commitRes.stderr || commitRes.stdout}`,
          conflictedFiles: [],
        };
      }
    }

    const mergeRes = runGit(workspace.path, ['merge', '--no-ff', branchName, '-m', `Merge ${branchName} into ${workspace.defaultBranch}`]);
    if (!mergeRes.ok) {
      const conflicts = runGit(workspace.path, ['diff', '--name-only', '--diff-filter=U']);
      const conflictedFiles = conflicts.ok && conflicts.stdout ? conflicts.stdout.split(/\r?\n/).filter(Boolean) : [];
      runGit(workspace.path, ['merge', '--abort']);
      return {
        merged: false,
        message: mergeRes.stderr || mergeRes.stdout || 'Merge conflict detected; merge aborted cleanly.',
        conflictedFiles,
      };
    }

    return {
      merged: true,
      message: mergeRes.stdout || `Merged ${branchName} cleanly.`,
      conflictedFiles: [],
    };
  }
}
