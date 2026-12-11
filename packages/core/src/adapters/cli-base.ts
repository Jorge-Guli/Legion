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

/**
 * Acciones que el CLI bloqueó por permisos (Antigravity: `denied_actions`; Claude Code: `permission_denials`).
 * Genérico: cualquier CLI que reporte algo parecido entra por acá.
 */
export function extractDeniedActions(records: Record<string, unknown>[]): string[] {
  const names = new Set<string>();
  for (const rec of records) {
    for (const key of ['denied_actions', 'permission_denials']) {
      const list = rec[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item === 'string') names.add(item);
        else if (item && typeof item === 'object') {
          const o = item as Record<string, unknown>;
          const name = o.display_name ?? o.tool_name ?? o.name ?? o.action;
          if (typeof name === 'string' && name.trim()) names.add(name.trim());
        }
      }
    }
  }
  return [...names];
}

/** Detalle legible de cada bloqueo: `Edit (index.html)`, `Bash (npm test)`. */
export function extractDeniedDetails(records: Record<string, unknown>[]): string[] {
  const out = new Set<string>();
  const pick = (o: Record<string, unknown> | undefined): string | undefined => {
    if (!o) return undefined;
    for (const k of ['target', 'file_path', 'path', 'command', 'url', 'pattern']) {
      const v = o[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return undefined;
  };
  for (const rec of records) {
    for (const key of ['denied_actions', 'permission_denials']) {
      const list = rec[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item === 'string') {
          out.add(item);
          continue;
        }
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const name = o.display_name ?? o.tool_name ?? o.name ?? o.action;
        if (typeof name !== 'string' || !name.trim()) continue;
        const input = (o.tool_input ?? o.input ?? o.args) as Record<string, unknown> | undefined;
        const target = pick(o) ?? pick(typeof input === 'object' ? input : undefined);
        out.add(target ? `${name.trim()} (${target.length > 120 ? `${target.slice(0, 120)}…` : target})` : name.trim());
      }
    }
  }
  return [...out];
}

/** Texto de la respuesta; si el CLI devolvió JSON sin texto, nunca se muestra el JSON crudo. */
export function resolveResponseText(records: Record<string, unknown>[], stdout: string): string {
  return extractTextFromRecords(records) || (records.length > 0 ? '' : stdout.trim());
}
