import { executeCliAdapter, extractDeniedActions, extractSessionIdFromRecords, resolveResponseText } from './cli-base.js';
import { resolveExecutable } from './discovery.js';
import { detectRateLimit, extractJsonRecords, type AgentAdapter, type CommandSpec, type RunRequest, type RunResult } from './types.js';

export class AntigravityAdapter implements AgentAdapter {
  readonly provider = 'antigravity' as const;

  constructor(private readonly executableOverride?: string) {}

  buildCommand(req: RunRequest): CommandSpec {
    const command = this.executableOverride || resolveExecutable('antigravity') || 'agy';
    const args: string[] = ['-p', req.prompt, '--output-format', 'json'];

    if (req.externalSessionId) {
      args.push('--conversation', req.externalSessionId);
    }
    if (req.agent.model) {
      args.push('--model', req.agent.model);
    }
    if (req.permissionMode === 'plan') {
      args.push('--mode', 'plan');
    } else if (req.permissionMode === 'auto') {
      // accept-edits sigue pidiendo aprobación para comandos y en -p eso es una negación: auto los permite
      // (sandbox / comandos seguros) y el CLI frena lo irreversible.
      args.push('--mode', 'auto');
    }

    return {
      command,
      args,
      env: {},
    };
  }

  parseOutput(stdout: string, stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult {
    const records = extractJsonRecords(stdout);
    const sessionId = extractSessionIdFromRecords(records, fallbackSessionId);
    const text = resolveResponseText(records, stdout);
    const combined = `${stdout}\n${stderr}`;
    const rateLimited = detectRateLimit(exitCode !== 0, stderr, text);
    const errorMessage = exitCode !== 0 ? stderr.trim() || text || `agy exited with code ${exitCode}` : null;

    return {
      text,
      externalSessionId: sessionId,
      exitCode,
      rateLimited,
      errorMessage,
      rawOutput: combined.trim(),
      deniedActions: extractDeniedActions(records),
    };
  }

  run(req: RunRequest): Promise<RunResult> {
    return executeCliAdapter(this, req);
  }
}
