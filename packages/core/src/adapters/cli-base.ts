import type { AgentAdapter, RunRequest, RunResult } from './types.js';
import { isRateLimitText } from './types.js';
import { spawnCommand } from './discovery.js';

export async function executeCliAdapter(adapter: AgentAdapter, req: RunRequest): Promise<RunResult> {
  const spec = adapter.buildCommand(req);
  try {
    const out = await spawnCommand(spec.command, spec.args, {
      cwd: req.cwd,
      env: spec.env,
      signal: req.signal,
    });
    return adapter.parseOutput(out.stdout, out.stderr, out.exitCode, req.externalSessionId ?? null);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      text: '',
      externalSessionId: req.externalSessionId ?? null,
      exitCode: 1,
      rateLimited: isRateLimitText(msg),
      errorMessage: msg,
      rawOutput: msg,
    };
  }
}

export function extractSessionIdFromRecords(
  records: Record<string, unknown>[],
  fallbackSessionId?: string | null
): string | null {
  for (let i = records.length - 1; i >= 0; i--) {
    const rec = records[i];
    for (const key of ['session_id', 'sessionId', 'conversation_id', 'conversationId', 'sessionID']) {
      const val = rec[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    }
    const part = rec.part;
    if (part && typeof part === 'object') {
      const sid = (part as Record<string, unknown>).sessionID;
      if (typeof sid === 'string' && sid.trim().length > 0) return sid.trim();
    }
  }
  return fallbackSessionId ?? null;
}

export function extractTextFromRecords(records: Record<string, unknown>[]): string {
  const chunks: string[] = [];
  for (const rec of records) {
    if (typeof rec.result === 'string' && rec.result.trim()) {
      return rec.result.trim();
    }
    if (typeof rec.response === 'string' && rec.response.trim()) {
      return rec.response.trim();
    }
    if (typeof rec.text === 'string' && rec.text.trim()) {
      chunks.push(rec.text);
    }
    if (typeof rec.content === 'string' && rec.content.trim() && rec.type === 'assistant') {
      chunks.push(rec.content);
    }
    if (rec.part && typeof rec.part === 'object') {
      const p = rec.part as Record<string, unknown>;
      if (typeof p.text === 'string' && p.text.trim()) {
        chunks.push(p.text);
      }
    }
    if (rec.message && typeof rec.message === 'object') {
      const m = rec.message as Record<string, unknown>;
      if (Array.isArray(m.content)) {
        for (const item of m.content) {
          if (item && typeof item === 'object' && (item as Record<string, unknown>).type === 'text') {
            const t = (item as Record<string, unknown>).text;
            if (typeof t === 'string' && t.trim()) chunks.push(t);
          }
        }
      }
    }
  }
  return chunks.join('\n').trim();
}
