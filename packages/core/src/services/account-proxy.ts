/** URL y clave actuales de una conexión (cuenta). null si ya no existe o no tiene endpoint. */
export type AgentEndpointResolver = (
  agentId: string
) => { baseUrl: string; apiKey: string | null; /** Es el FreeLLMAPI integrado (ya probó todos sus proveedores). */ freeLlmApi?: boolean } | null;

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

/** Mensaje de error que trae el cuerpo de un servicio compatible con OpenAI (`error.message`), recortado. */
function upstreamMessage(text: string, max = 200): string | null {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    const raw =
      typeof parsed.error === 'string'
        ? parsed.error
        : typeof parsed.error?.message === 'string'
          ? parsed.error.message
          : typeof parsed.message === 'string'
            ? parsed.message
            : null;
    if (!raw) return null;
    const oneLine = raw.replace(/\s+/g, ' ').trim();
    return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
  } catch {
    return null;
  }
}

/** Motivo de cada intento de FreeLLMAPI (`errorClass`), en castellano y sin "timeout" (Qwen lo reescribe). */
const ATTEMPT_REASON: Record<string, string> = {
  timeout: 'no respondió a tiempo',
  rate_limited: 'saturado o sin cuota',
  daily_quota_exhausted: 'sin cuota diaria',
  out_of_credits: 'sin créditos',
  auth: 'rechazó la clave',
  forbidden: 'rechazó el pedido',
  context_too_large: 'pedido demasiado largo para el modelo',
  model_not_found: 'el modelo ya no existe',
  server_error: 'falló del lado del servicio',
};

/**
 * Recorrido de intentos que FreeLLMAPI pone en su error ("Attempt trail: plataforma/modelo keyN: clase; ..."),
 * como "plataforma/modelo (motivo), ...". null si el error no lo trae.
 */
export function describeAttemptTrail(text: string): string | null {
  const message = upstreamMessage(text, Number.POSITIVE_INFINITY) ?? text;
  const match = /Attempt trail:\s*(.+?)(?:\.\s+Last error:|\.\s*$|$)/s.exec(message);
  if (!match) return null;
  const parts = match[1]
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const more = /^\+(\d+) more$/.exec(p);
      if (more) return `y ${more[1]} más`;
      const m = /^(\S+?)\s+key\d+:\s*(\S+)$/.exec(p);
      if (!m) return p;
      const reason = ATTEMPT_REASON[m[2]] ?? m[2].replace(/_/g, ' ');
      return `${m[1]} (${reason})`;
    });
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Saca "timeout"/"timed out" de un texto: Qwen reemplaza cualquier error que los tenga por "Request timeout after Ns". */
function withoutTimeoutWords(text: string): string {
  return text.replace(/timed\s*out|time\s*-?\s*out/gi, 'sin respuesta a tiempo');
}

function passThrough(res: Response): Response {
  const headers = new Headers();
  const contentType = res.headers.get('content-type');
  if (contentType) headers.set('Content-Type', contentType);
  const cacheControl = res.headers.get('cache-control');
  if (cacheControl) headers.set('Cache-Control', cacheControl);
  return new Response(res.body, { status: res.status, headers });
}

/**
 * Proxy de las cuentas con endpoint /v1 (agregadores, APIs y FreeLLMAPI). opencode le habla a Legion con una
 * clave efímera; Legion le habla al servicio con la clave real y convierte los cortes en errores que no se reintentan.
 */
export class AccountProxy {
  /** Último error final por cuenta, para que el chat muestre el motivo si el CLI no lo cuenta. */
  private readonly lastErrors = new Map<string, { message: string; at: number }>();

  constructor(private readonly resolveAgent: AgentEndpointResolver) {}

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

  /**
   * Proxy de una cuenta de agregador: el CLI le habla a Legion y Legion al servicio con la clave real.
   * Si el servicio está saturado o falla, corta el turno con un aviso en vez de dejar al CLI reintentando.
   */
  async proxyAccountChat(agentId: string, label: string, body: Record<string, unknown>): Promise<Response> {
    const endpoint = this.resolveAgent(agentId);
    if (!endpoint) return this.fail(agentId, `${label} no está disponible ahora: la cuenta no tiene URL o, si es la de FreeLLMAPI, todavía está arrancando o falló (abrí la cuenta Gratis con el lápiz).`);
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
      const text = await res.text().catch(() => '');
      const detail = status === 429 ? freeLlmApiPause(text) : null;
      if (detail) return this.fail(agentId, `${label}: ${detail}`);
      if (endpoint.freeLlmApi) {
        // FreeLLMAPI ya probó todos sus proveedores: reintentar no sirve de mucho. Se dice qué probó y por qué falló.
        const trail = describeAttemptTrail(text);
        const why = trail ? `Probó: ${trail}.` : (() => {
          const raw = upstreamMessage(text);
          return `(HTTP ${status}${raw ? `: ${withoutTimeoutWords(raw)}` : ''}).`;
        })();
        return this.fail(
          agentId,
          `${label}: ningún proveedor gratis pudo responder. ${why} ` +
            'Los proveedores sin clave suelen estar saturados o ser lentos con los pedidos largos de los CLIs; ' +
            'con una cuenta con clave gratis (Groq, Google AI Studio, OpenRouter, Cerebras…) FreeLLMAPI la usa primero.'
        );
      }
      const hint =
        status === 429
          ? ' Elegí otro modelo, esperá un rato o usá la cuenta "Gratis (FreeLLMAPI)", que pasa sola a otro proveedor.'
          : status === 401 || status === 403
            ? ' Revisá la clave de la cuenta.'
            : ' Probá de nuevo o elegí otro modelo.';
      return this.fail(agentId, `${label}: el modelo ${model} ${upstreamProblem(status)}.${hint}`);
    }
    return passThrough(res);
  }
}
