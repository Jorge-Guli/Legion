import type { CliModelOption, EndpointPreset } from '@legion/shared';

/**
 * Proveedores cuyos modelos se usan sin pagar por token: locales, el pool de Legion y APIs con tier gratuito
 * (con límites de uso). En los agregadores (OpenRouter, Kilo, HuggingFace) se decide modelo por modelo.
 */
const FREE_TIER_PRESETS = new Set<EndpointPreset>([
  'legion_free_pool',
  'freellmapi',
  'ollama',
  'ollama_cloud',
  'groq',
  'cerebras',
  'google_ai_studio',
  'github_models',
  'nvidia_nim',
  'mistral',
]);

const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i;

export interface CatalogResult {
  models: CliModelOption[];
  error?: string;
}

interface RawModel {
  id?: unknown;
  name?: unknown;
  pricing?: { prompt?: unknown; completion?: unknown } | null;
  supported_parameters?: unknown;
  isFree?: unknown;
  is_free?: unknown;
  /** FreeLLMAPI: false si ningún proveedor configurado lo sirve ahora (falta clave del servicio). */
  available?: unknown;
}

const isZero = (v: unknown) => v !== undefined && v !== null && v !== '' && Number(v) === 0;

/** Traduce un modelo de `/models` (formato OpenAI, con los extras de OpenRouter/Kilo si vienen). */
export function toModelOption(raw: RawModel, preset: EndpointPreset | null, baseUrl: string): CliModelOption | null {
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (raw.available === false) return null;
  const id = raw.id;
  const label = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
  const priced = raw.pricing && (raw.pricing.prompt !== undefined || raw.pricing.completion !== undefined);
  // Si el proveedor informa el precio, manda el precio; si no, el tier del proveedor o que sea local.
  const free =
    raw.isFree === true ||
    raw.is_free === true ||
    /[:-]free$/i.test(id) ||
    (priced
      ? isZero(raw.pricing?.prompt) && isZero(raw.pricing?.completion)
      : (preset !== null && FREE_TIER_PRESETS.has(preset)) || LOCAL_URL.test(`${baseUrl.replace(/\/+$/, '')}/`));
  const tools = Array.isArray(raw.supported_parameters) ? raw.supported_parameters.includes('tools') : null;
  return { id, label, free, tools };
}

const cache = new Map<string, { at: number; result: CatalogResult }>();
const CACHE_MS = 5 * 60_000;

/** Modelos que ofrece un endpoint OpenAI-compatible, marcando cuáles son gratis y cuáles admiten herramientas. */
export async function listEndpointModels(opts: {
  baseUrl: string;
  apiKey?: string | null;
  preset?: EndpointPreset | null;
  refresh?: boolean;
}): Promise<CatalogResult> {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const preset = opts.preset ?? null;
  const cacheKey = `${base}|${preset ?? ''}|${opts.apiKey ? 'k' : ''}`;
  const hit = cache.get(cacheKey);
  if (!opts.refresh && hit && Date.now() - hit.at < CACHE_MS) return hit.result;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;

  let error = 'No se pudo obtener la lista de modelos';
  try {
    const res = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const json = (await res.json()) as { data?: RawModel[] } | RawModel[];
      const list = Array.isArray(json) ? json : json.data;
      if (Array.isArray(list)) {
        const models = list
          .map((m) => toModelOption(m, preset, base))
          .filter((m): m is CliModelOption => m !== null)
          // `auto` (FreeLLMAPI, routers) primero; después los gratis.
          .sort(
            (a, b) =>
              Number(b.id === 'auto') - Number(a.id === 'auto') ||
              Number(Boolean(b.free)) - Number(Boolean(a.free)) ||
              a.id.localeCompare(b.id)
          );
        const result = { models };
        cache.set(cacheKey, { at: Date.now(), result });
        return result;
      }
      error = `Respuesta inesperada en ${base}/models`;
    } else {
      error = res.status === 401 || res.status === 403 ? `La clave no es válida (HTTP ${res.status})` : `HTTP ${res.status} en ${base}/models`;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  // Ollama viejo sin /v1/models: /api/tags.
  if (base.includes('11434') || /ollama/i.test(base)) {
    const root = base.replace(/\/v1$/i, '');
    try {
      const res = await fetch(`${root}/api/tags`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const json = (await res.json()) as { models?: Array<{ name?: unknown }> };
        const models = (json.models ?? [])
          .map((m) => toModelOption({ id: m.name }, preset ?? 'ollama', base))
          .filter((m): m is CliModelOption => m !== null);
        const result = { models };
        cache.set(cacheKey, { at: Date.now(), result });
        return result;
      }
      error = `HTTP ${res.status} en ${root}/api/tags`;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  if (/127\.0\.0\.1:3001|localhost:3001/i.test(base) && /fetch failed|ECONNREFUSED/i.test(error)) {
    error = 'No hay un servidor FreeLLMAPI externo corriendo en el puerto 3001.';
  }
  return { models: [], error };
}
