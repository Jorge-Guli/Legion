import { randomUUID } from 'node:crypto';
import type { AgentAdapter, CommandSpec, RunRequest, RunResult } from './types.js';

export type MockHandler = (req: RunRequest) => Promise<Partial<RunResult>> | Partial<RunResult>;

export class MockAdapter implements AgentAdapter {
  readonly provider = 'mock' as const;
  public calls: RunRequest[] = [];
  private handler?: MockHandler;

  constructor(handler?: MockHandler) {
    this.handler = handler;
  }

  setHandler(handler: MockHandler): void {
    this.handler = handler;
  }

  buildCommand(req: RunRequest): CommandSpec {
    return {
      command: 'mock',
      args: [req.prompt],
      env: {},
    };
  }

  parseOutput(stdout: string, _stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult {
    return {
      text: stdout,
      externalSessionId: fallbackSessionId ?? `mock-sess-${randomUUID().slice(0, 8)}`,
      exitCode,
      rateLimited: false,
      errorMessage: null,
      rawOutput: stdout,
    };
  }

  async run(req: RunRequest): Promise<RunResult> {
    this.calls.push(req);
    const sessionId = req.externalSessionId ?? `mock-sess-${req.agent.id}-${randomUUID().slice(0, 6)}`;
    if (this.handler) {
      const partial = await this.handler(req);
      return {
        text: partial.text ?? `[mock:${req.agent.name}] OK`,
        externalSessionId: partial.externalSessionId !== undefined ? partial.externalSessionId : sessionId,
        exitCode: partial.exitCode ?? 0,
        rateLimited: partial.rateLimited ?? false,
        errorMessage: partial.errorMessage ?? null,
        rawOutput: partial.rawOutput ?? partial.text ?? '',
        deniedActions: partial.deniedActions,
        deniedDetails: partial.deniedDetails,
      };
    }
    return {
      text: `[mock:${req.agent.name}] Processed: ${req.prompt.slice(0, 80)}`,
      externalSessionId: sessionId,
      exitCode: 0,
      rateLimited: false,
      errorMessage: null,
      rawOutput: '',
    };
  }
}
