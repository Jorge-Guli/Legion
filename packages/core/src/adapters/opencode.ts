import { executeCliAdapter, extractDeniedActions, extractDeniedDetails, extractSessionIdFromRecords, extractTextFromRecords, resolveResponseText } from './cli-base.js';
import { runAcpTurn } from './acp-client.js';
import { resolveExecutable } from './discovery.js';
import { detectRateLimit, type CommandCatalog, extractJsonRecords, type AgentAdapter, type CommandSpec, type RunRequest, type RunResult } from './types.js';

export class OpenCodeAdapter implements AgentAdapter {
  readonly provider = 'opencode' as const;
  readonly commandCatalog: CommandCatalog = {
    dirs: [
      { base: 'workspace', path: '.opencode/command', kind: 'commands' },
      { base: 'workspace', path: '.opencode/commands', kind: 'commands' },
      { base: 'workspace', path: '.opencode/skill', kind: 'skills' },
      { base: 'workspace', path: '.opencode/skills', kind: 'skills' },
      { base: 'home', path: '.config/opencode/command', kind: 'commands' },
      { base: 'home', path: '.config/opencode/commands', kind: 'commands' },
      { base: 'home', path: '.config/opencode/skill', kind: 'skills' },
      { base: 'home', path: '.config/opencode/skills', kind: 'skills' },
    ],
  };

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

    // "auto" solo existe en el router de Legion (endpoint). Sin endpoint, opencode elige su modelo por defecto.
    if (effectiveModel && !(effectiveModel === 'auto' && !req.agent.baseUrl)) {
      args.push('-m', effectiveModel);
    }

    const env: Record<string, string | undefined> = {};
    if (req.agent.baseUrl) {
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
    const text = hasErrorRecords ? '' : resolveResponseText(records, stdout);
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
      deniedActions: extractDeniedActions(records),
      deniedDetails: extractDeniedDetails(records),
    };
  }

  run(req: RunRequest): Promise<RunResult> {
    if (!req.onPermissionRequest) return executeCliAdapter(this, req);
    // En vivo por ACP (`opencode acp`). Modos de opencode: build y plan. "Sin preguntar" = build + Legion aprueba todo.
    const spec = this.buildCommand(req);
    const m = spec.args.indexOf('-m');
    return runAcpTurn({
      command: spec.command,
      args: ['acp'],
      cwd: req.cwd,
      env: spec.env,
      signal: req.signal,
      prompt: req.prompt,
      sessionId: req.externalSessionId,
      modeId: req.permissionMode === 'plan' ? 'plan' : 'build',
      modelId: m >= 0 ? spec.args[m + 1] : null,
      extraDirs: req.extraDirs,
      autoApprove: req.permissionMode === 'bypass',
      onPermissionRequest: req.onPermissionRequest,
    });
  }
}
