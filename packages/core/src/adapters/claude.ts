import { executeCliAdapter, extractDeniedActions, extractDeniedDetails, extractSessionIdFromRecords, resolveResponseText } from './cli-base.js';
import { resolveExecutable } from './discovery.js';
import { detectRateLimit, type CommandCatalog, extractJsonRecords, type AgentAdapter, type CommandSpec, type RunRequest, type RunResult } from './types.js';

const EFFORT_LEVEL_REGEX = /^(.*):(low|medium|high|xhigh|max)$/i;

export function parseClaudeModelAndEffort(modelSpec: string): { model: string; effort: string | null } {
  const trimmed = modelSpec.trim();
  const match = EFFORT_LEVEL_REGEX.exec(trimmed);
  if (match && match[1].trim().length > 0) {
    return { model: match[1].trim(), effort: match[2].toLowerCase() };
  }
  return { model: trimmed, effort: null };
}

export class ClaudeAdapter implements AgentAdapter {
  readonly provider = 'claude' as const;
  // En -p funcionan las skills y comandos propios empezando el prompt con /nombre
  // (https://code.claude.com/docs/en/headless). Los built-ins de la terminal no.
  readonly commandCatalog: CommandCatalog = {
    dirs: [
      { base: 'workspace', path: '.claude/skills', kind: 'skills' },
      { base: 'workspace', path: '.claude/commands', kind: 'commands' },
      { base: 'home', path: '.claude/skills', kind: 'skills' },
      { base: 'home', path: '.claude/commands', kind: 'commands' },
      { base: 'home', path: '.claude/plugins', kind: 'skills' },
    ],
  };

  constructor(private readonly executableOverride?: string) {}

  buildCommand(req: RunRequest): CommandSpec {
    const command = this.executableOverride || resolveExecutable('claude') || 'claude';
    const args: string[] = ['-p', req.prompt, '--output-format', 'json'];

    if (req.agent.model) {
      const { model, effort } = parseClaudeModelAndEffort(req.agent.model);
      if (model) {
        args.push('--model', model);
      }
      if (effort) {
        args.push('--effort', effort);
      }
    }
    if (req.externalSessionId) {
      args.push('--resume', req.externalSessionId);
    }
    if (req.permissionMode) {
      args.push('--permission-mode', req.permissionMode === 'bypass' ? 'bypassPermissions' : req.permissionMode);
    }
    if (req.grant?.length) {
      // Aprobado por el usuario desde Legion: solo esas herramientas, solo este turno.
      args.push('--allowedTools', req.grant.join(','));
    }
    for (const dir of req.extraDirs ?? []) {
      args.push('--add-dir', dir);
    }

    const env: Record<string, string | undefined> = {};
    if (req.agent.configDir) {
      env.CLAUDE_CONFIG_DIR = req.agent.configDir;
    }

    return { command, args, env };
  }

  parseOutput(stdout: string, stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult {
    const records = extractJsonRecords(stdout);
    const sessionId = extractSessionIdFromRecords(records, fallbackSessionId);
    const text = resolveResponseText(records, stdout);
    const combined = `${stdout}\n${stderr}`;
    const isErrorFlag = records.some((r) => r.is_error === true);
    const failed = exitCode !== 0 || isErrorFlag;
    const rateLimited = detectRateLimit(failed, stderr, text);
    const errorMessage =
      failed
        ? stderr.trim() || text || `claude exited with code ${exitCode}`
        : null;

    return {
      text,
      externalSessionId: sessionId,
      exitCode: isErrorFlag && exitCode === 0 ? 1 : exitCode,
      rateLimited,
      errorMessage,
      rawOutput: combined.trim(),
      deniedActions: extractDeniedActions(records),
      deniedDetails: extractDeniedDetails(records),
    };
  }

  run(req: RunRequest): Promise<RunResult> {
    return executeCliAdapter(this, req);
  }
}
