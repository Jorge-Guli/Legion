import { executeCliAdapter, extractSessionIdFromRecords, extractTextFromRecords } from './cli-base.js';
import { resolveExecutable } from './discovery.js';
import { detectRateLimit, extractJsonRecords, type AgentAdapter, type CommandSpec, type RunRequest, type RunResult } from './types.js';

export class OpenCodeAdapter implements AgentAdapter {
  readonly provider = 'opencode' as const;

  constructor(private readonly executableOverride?: string) {}

  buildCommand(req: RunRequest): CommandSpec {
    const command = this.executableOverride || resolveExecutable('opencode') || 'opencode';
    const args: string[] = ['run', req.prompt, '--format', 'json'];

    if (req.externalSessionId) {
      args.push('-s', req.externalSessionId);
    }

    const configObj: Record<string, unknown> = {};
    let effectiveModel = req.agent.model;

    if (req.agent.baseUrl) {
      const rawModel = req.agent.model.replace(/^legion_endpoint\//, '');
      effectiveModel = `legion_endpoint/${rawModel}`;
      configObj.provider = {
        legion_endpoint: {
          npm: '@ai-sdk/openai-compatible',
          name: req.agent.name,
          options: {
            baseURL: req.agent.baseUrl,
            apiKey: req.apiKey || 'legion-local',
          },
          models: {
            [rawModel]: { name: rawModel },
          },
        },
      };
      configObj.model = effectiveModel;
    }

    if (req.mcpUrl) {
      configObj.mcp = {
        legion: {
          type: 'remote',
          url: req.mcpUrl,
          enabled: true,
          oauth: false,
        },
      };
    }

    if (effectiveModel) {
      args.push('-m', effectiveModel);
    }

    const env: Record<string, string | undefined> = {};
    if (req.agent.baseUrl || req.mcpUrl) {
      env.OPENCODE_CONFIG_CONTENT = JSON.stringify(configObj);
    }

    return {
      command,
      args,
      env,
    };
  }

  parseOutput(stdout: string, stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult {
    const records = extractJsonRecords(stdout);
    const sessionId = extractSessionIdFromRecords(records, fallbackSessionId);
    const extractedText = extractTextFromRecords(records);

    const errorMessages: string[] = [];
    for (const rec of records) {
      if (rec.type === 'error') {
        const errObj = rec.error as Record<string, unknown> | undefined;
        const dataObj = errObj?.data as Record<string, unknown> | undefined;
        const msg =
          (typeof dataObj?.message === 'string' && dataObj.message.trim()) ||
          (typeof errObj?.message === 'string' && errObj.message.trim()) ||
          (typeof rec.message === 'string' && rec.message.trim());
        if (msg && !errorMessages.includes(msg)) {
          errorMessages.push(msg);
        }
      }
    }

    const hasErrorRecords = errorMessages.length > 0 && !extractedText;
    const text = extractedText || (hasErrorRecords ? '' : stdout.trim());
    const combined = `${stdout}\n${stderr}`;
    const effectiveExitCode = hasErrorRecords && exitCode === 0 ? 1 : exitCode;
    const rateLimited = detectRateLimit(effectiveExitCode !== 0, stderr, errorMessages.join('\n'), text);
    const errorMessage =
      effectiveExitCode !== 0
        ? errorMessages.join(' | ') || stderr.trim() || text || `opencode exited with code ${effectiveExitCode}`
        : null;

    return {
      text,
      externalSessionId: sessionId,
      exitCode: effectiveExitCode,
      rateLimited,
      errorMessage,
      rawOutput: combined.trim(),
    };
  }

  run(req: RunRequest): Promise<RunResult> {
    return executeCliAdapter(this, req);
  }
}
