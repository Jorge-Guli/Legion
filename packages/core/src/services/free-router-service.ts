import type { RouterProviderEntry, RouterStatus } from '@legion/shared';
import type { RouterRepository } from '../db/router-repository.js';

/** Clave con la que el pool registra sus errores (las cuentas usan su id). */
export const POOL_ERROR_KEY = 'legion_free_pool';

function parseRetryAfterMs(headers: Headers): number {
  const raw = headers.get('retry-after');
  if (!raw) return 60_000;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.max(1000, Math.round(seconds * 1000));
  }
  const targetMs = Date.parse(raw);
  if (Number.isFinite(targetMs)) {
    return Math.max(1000, targetMs - Date.now());
  }
  return 60_000;
}

/** URL y clave actuales de una conexión (cuenta). null si ya no existe o no tiene endpoint. */
export type AgentEndpointResolver = (agentId: string) => { baseUrl: string; apiKey: string | null } | null;

/** El modelo no sirve para este pedido (por ejemplo, no admite herramientas): se prueba el siguiente sin castigarlo. */
function isUnsupportedRequest(status: number, text: string): boolean {
  if (status === 404) return true;
  return status === 400 && /tool|function.?call/i.test(text);
}

/**
 * Error que corta el turno. opencode reintenta para siempre un 429/5xx y cualquier texto con
 * "rate limit", "too many requests" u "overloaded": por eso va como 400 y con un mensaje propio,
 * sin repetir el texto del servicio.
 */
export function finalError(message: string): Response {
  return new Response(JSON.stringify({ error: { message, type: 'invalid_request_error', code: 'legion_upstream' } }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  });
}

function upstreamProblem(status: number): string {
  if (status === 429) return 'está saturado o sin cuota por ahora (HTTP 429)';
  if (status === 401 || status === 403) return `rechazó la clave (HTTP ${status})`;
  return `falló del lado del servicio (HTTP ${status})`;
}

/**
 * FreeLLMAPI explica un 429 con cuántas claves están en pausa y cuándo vuelve la primera
 * (`error.retryAtMs`, `error.pausedKeyCount`). Se arma el aviso con eso, en castellano.
 */
function freeLlmApiPause(text: string): string | null {
  let err: { retryAtMs?: unknown; pausedKeyCount?: unknown } | undefined;
  try {
    err = (JSON.parse(text) as { error?: typeof err }).error;
  } catch {
    return null;
  }
  if (!err || typeof err.retryAtMs !== 'number') return null;
  const when = new Date(err.retryAtMs).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const keys = typeof err.pausedKeyCount === 'number' && err.pausedKeyCount > 0 ? `${err.pausedKeyCount} clave(s) en pausa` : 'las claves están en pausa';
  return (
    `para este modelo ${keys} por los límites gratis; vuelve a las ${when}. ` +
    'Elegí el modelo "auto" para que use cualquier proveedor libre, o sumá cuentas de otros servicios.'
  );
}

function passThrough(res: Response): Response {
  const headers = new Headers();
  const contentType = res.headers.get('content-type');
  if (contentType) headers.set('Content-Type', contentType);
  const cacheControl = res.headers.get('cache-control');
  if (cacheControl) headers.set('Cache-Control', cacheControl);
  return new Response(res.body, { status: res.status, headers });
}

export class FreeRouterService {
  /** Último error final por cuenta (o del pool), para que el chat muestre el motivo si el CLI no lo cuenta. */
  private readonly lastErrors = new Map<string, { message: string; at: number }>();

  takeError(key: string, since: number): string | null {
    const entry = this.lastErrors.get(key);
    if (!entry || entry.at < since) return null;
    this.lastErrors.delete(key);
    return entry.message;
  }

  private fail(key: string, message: string): Response {
    this.lastErrors.set(key, { message, at: Date.now() });
    return finalError(message);
  }

  constructor(
    private readonly routerRepo: RouterRepository,
    private readonly resolveAgent?: AgentEndpointResolver
  ) {}

  private endpointFor(candidate: RouterProviderEntry): { baseUrl: string; apiKey: string | null } | null {
    if (candidate.agentId) return this.resolveAgent?.(candidate.agentId) ?? null;
    return { baseUrl: candidate.baseUrl, apiKey: this.routerRepo.getDecryptedApiKey(candidate.id) };
  }

  getStatus(): RouterStatus {
    const strategy = this.routerRepo.getStrategy();
    const providers = this.routerRepo.listProviders();
    const now = Date.now();
    let activeCount = 0;
    let coolingDownCount = 0;

    for (const provider of providers) {
      if (!provider.enabled) continue;
      if (provider.cooldownUntil && Date.parse(provider.cooldownUntil) > now) {
        coolingDownCount += 1;
      } else {
        activeCount += 1;
      }
    }

    return {
      strategy,
      providers,
      activeCount,
      coolingDownCount,
    };
  }

  selectCandidates(requestedModel?: string): RouterProviderEntry[] {
    const now = Date.now();
    const strategy = this.routerRepo.getStrategy();
    const normalizedModel = requestedModel ? requestedModel.replace(/^legion_endpoint\//, '') : 'auto';

    let candidates = this.routerRepo.listProviders().filter((p) => {
      if (!p.enabled) return false;
      if (p.cooldownUntil && Date.parse(p.cooldownUntil) > now) return false;
      return true;
    });

    if (normalizedModel && normalizedModel !== 'auto') {
      candidates = candidates.filter(
        (p) => p.model === normalizedModel || p.id === normalizedModel || `${p.preset}/${p.model}` === normalizedModel
      );
    }

    return candidates.sort((a, b) => {
      if (strategy === 'fastest') {
        const la = a.avgLatencyMs ?? Number.MAX_SAFE_INTEGER;
        const lb = b.avgLatencyMs ?? Number.MAX_SAFE_INTEGER;
        if (la !== lb) return la - lb;
      } else if (strategy === 'balanced') {
        if (a.requestCount !== b.requestCount) return a.requestCount - b.requestCount;
      }
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }

  listModels(): {
    object: 'list';
    data: Array<{ id: string; object: 'model'; created: number; owned_by: string }>;
  } {
    const created = Math.floor(Date.now() / 1000);
    const seen = new Set<string>(['auto']);
    const data: Array<{ id: string; object: 'model'; created: number; owned_by: string }> = [
      { id: 'auto', object: 'model', created, owned_by: 'legion-free-pool' },
    ];

    for (const provider of this.routerRepo.listProviders()) {
      if (!provider.enabled) continue;
      if (!seen.has(provider.model)) {
        seen.add(provider.model);
        data.push({
          id: provider.model,
          object: 'model',
          created,
          owned_by: provider.preset,
        });
      }
    }

    return { object: 'list', data };
  }

  async proxyChatCompletions(body: Record<string, unknown>): Promise<Response> {
    const requestedModel = typeof body.model === 'string' ? body.model : 'auto';
    const candidates = this.selectCandidates(requestedModel);

    if (candidates.length === 0) return this.fail(POOL_ERROR_KEY, this.noCandidatesMessage());

    const errors: string[] = [];

    for (const candidate of candidates) {
      const endpoint = this.endpointFor(candidate);
      if (!endpoint) {
        errors.push(`${candidate.name}: la conexión ya no existe`);
        continue;
      }
      const targetUrl = `${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const forwardBody = { ...body, model: candidate.model };
      const apiKey = endpoint.apiKey;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const startedAt = Date.now();
      try {
        const res = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(forwardBody),
          signal: AbortSignal.timeout(120_000),
        });

        if (res.ok) {
          this.routerRepo.recordSuccess(candidate.id, Date.now() - startedAt);
          return passThrough(res);
        }

        const errText = (await res.text().catch(() => `HTTP ${res.status}`)).slice(0, 300);
        if (isUnsupportedRequest(res.status, errText)) {
          errors.push(`${candidate.model}: no sirve para este pedido (HTTP ${res.status})`);
          continue;
        }
        if (res.status === 429 || res.status >= 500 || res.status === 401 || res.status === 403) {
          const cooldownMs = res.status === 429 ? parseRetryAfterMs(res.headers) : 60_000;
          const summary = `HTTP ${res.status}: ${errText || 'Upstream error'}`;
          this.routerRepo.recordFailure(candidate.id, summary, cooldownMs);
          errors.push(`${candidate.model}: ${upstreamProblem(res.status)}`);
          continue;
        }

        // Non-retryable 4xx (e.g. 400 malformed prompt)
        return new Response(errText, {
          status: res.status,
          headers: { 'Content-Type': res.headers.get('content-type') || 'application/json' },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.routerRepo.recordFailure(candidate.id, msg, 60_000);
        errors.push(`${candidate.model}: no se pudo conectar`);
      }
    }

    return this.fail(
      POOL_ERROR_KEY,
      `Ningún modelo de "Modelos gratis" respondió. ${errors.join('; ')}. ` +
        'Los que fallaron quedan en pausa un rato: probá de nuevo en unos minutos o sumá otros modelos.'
    );
  }

  private noCandidatesMessage(): string {
    const enabled = this.routerRepo.listProviders().filter((p) => p.enabled);
    if (enabled.length === 0) return '"Modelos gratis" no tiene modelos activos: sumá alguno desde una cuenta de agregador.';
    const until = enabled
      .map((p) => (p.cooldownUntil ? Date.parse(p.cooldownUntil) : NaN))
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b)[0];
    const when = until ? ` El primero vuelve a las ${new Date(until).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}.` : '';
    return `Todos los modelos de "Modelos gratis" están en pausa porque fallaron hace poco.${when} Probá más tarde o sumá otros modelos.`;
  }

  /**
   * Proxy de una cuenta de agregador: el CLI le habla a Legion y Legion al servicio con la clave real.
   * Si el servicio está saturado o falla, corta el turno con un aviso en vez de dejar al CLI reintentando.
   */
  async proxyAccountChat(agentId: string, label: string, body: Record<string, unknown>): Promise<Response> {
    const endpoint = this.resolveAgent?.(agentId);
    if (!endpoint) return this.fail(agentId, 'Esa cuenta ya no existe o no tiene URL.');
    const model = typeof body.model === 'string' ? body.model : '?';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
    let res: Response;
    try {
      res = await fetch(`${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(300_000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.fail(agentId, `No se pudo conectar con ${label} (${msg}).`);
    }
    if (res.ok) return passThrough(res);
    const status = res.status;
    if (status === 429 || status >= 500 || status === 401 || status === 403) {
      const detail = status === 429 ? freeLlmApiPause(await res.text().catch(() => '')) : null;
      if (detail === null) await res.body?.cancel().catch(() => {});
      if (detail) return this.fail(agentId, `${label}: ${detail}`);
      const hint =
        status === 429
          ? ' Elegí otro modelo, esperá un rato o usá la cuenta "Modelos gratis", que pasa sola al siguiente.'
          : status === 401 || status === 403
            ? ' Revisá la clave de la cuenta.'
            : ' Probá de nuevo o elegí otro modelo.';
      return this.fail(agentId, `${label}: el modelo ${model} ${upstreamProblem(status)}.${hint}`);
    }
    return passThrough(res);
  }
}
