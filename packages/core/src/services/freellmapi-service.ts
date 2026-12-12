import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { CUSTOM_PRESETS, PLATFORM_BY_PRESET, isFreeLlmApiAccount } from '@legion/shared';
import type { AgentProfile, FreeLlmApiKeySource, FreeLlmApiStatus } from '@legion/shared';
import type { LegionRepository } from '../db/repositories.js';
import type { SecretBox } from '../security/crypto.js';

/** Id de la cuenta que Legion crea para usar su FreeLLMAPI (la que vino del pool viejo conserva su id). */
export const FREELLMAPI_ACCOUNT_ID = 'legion-freellmapi';

export { isFreeLlmApiAccount } from '@legion/shared';

interface Secrets {
  encryptionKey: string;
  adminPassword: string;
}

interface DeclarativeConfig {
  admin: { email: string; password: string };
  keys: Array<{ platform: string; key: string; label: string; enabled: boolean }>;
  customProviders: Array<{ baseUrl: string; label: string; apiKey?: string }>;
}

/** Cuenta del panel de FreeLLMAPI que usa Legion (FreeLLMAPI exige un email válido). */
const ADMIN_EMAIL = 'legion@legion.local';

const here = dirname(fileURLToPath(import.meta.url));
/**
 * El bundle vive en packages/core/vendor (se arma con scripts/build-freellmapi.mjs). En el instalador viene aparte
 * y la app lo indica con LEGION_FREELLMAPI_PATH.
 */
export const DEFAULT_SERVER_PATH = resolve(here, '..', '..', 'vendor', 'freellmapi', 'server.mjs');

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolvePort(port));
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Corre el servidor de FreeLLMAPI que viene dentro de Legion, como un proceso hijo del daemon:
 * solo en 127.0.0.1, en un puerto libre, con su base en `<dataDir>/freellmapi`.
 *
 * Legion es la única interfaz: las claves salen de las cuentas de Legion y entran por la config
 * declarativa de FreeLLMAPI (`FREEAPI_CONFIG_JSON`) en cada arranque. Si cambian, se reinicia.
 */
/** Fila de la cadena de respaldo de FreeLLMAPI (`GET /api/fallback`), solo lo que usa Legion. */
export interface FallbackRow {
  modelDbId: number;
  platform: string;
  priority: number;
  enabled: boolean;
}

/**
 * Cadena reordenada con los proveedores sin clave al final, conservando el orden dentro de cada grupo
 * y lo prendido. null si ya estaba así (no hace falta escribir).
 */
export function keyedProvidersFirst(
  rows: FallbackRow[],
  keyless: Set<string>
): Array<{ modelDbId: number; priority: number; enabled: boolean }> | null {
  const byPriority = [...rows].sort((a, b) => a.priority - b.priority || a.modelDbId - b.modelDbId);
  const ordered = [...byPriority.filter((r) => !keyless.has(r.platform)), ...byPriority.filter((r) => keyless.has(r.platform))];
  if (ordered.every((r, i) => r === byPriority[i])) return null;
  return ordered.map((r, i) => ({ modelDbId: r.modelDbId, priority: i + 1, enabled: r.enabled }));
}

export class FreeLlmApiService {
  private child: ChildProcess | null = null;
  private port: number | null = null;
  private unifiedKey: string | null = null;
  private state: FreeLlmApiStatus['state'] = 'off';
  private error: string | null = null;
  private log: string[] = [];
  private syncTimer: NodeJS.Timeout | null = null;
  private starting: Promise<void> | null = null;
  private stopped = false;
  private secrets: Secrets | null = null;
  private adminToken: string | null = null;
  private keylessActive: string[] = [];
  private keylessTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repo: LegionRepository,
    private readonly secretBox: SecretBox,
    private readonly opts: { dataDir: string; serverPath?: string; nodePath?: string; startTimeoutMs?: number }
  ) {}

  private get dir(): string {
    return join(this.opts.dataDir, 'freellmapi');
  }

  private get serverPath(): string {
    return this.opts.serverPath ?? process.env.LEGION_FREELLMAPI_PATH ?? DEFAULT_SERVER_PATH;
  }

  get available(): boolean {
    return existsSync(this.serverPath);
  }

  /** URL /v1 y clave única, si está corriendo. */
  endpoint(): { baseUrl: string; apiKey: string } | null {
    if (this.state !== 'running' || !this.port || !this.unifiedKey) return null;
    return { baseUrl: `http://127.0.0.1:${this.port}/v1`, apiKey: this.unifiedKey };
  }

  status(): FreeLlmApiStatus {
    const version = this.readVersion();
    return {
      state: this.available ? this.state : 'missing',
      port: this.port,
      error: this.error,
      version: version?.version ?? null,
      commit: version?.commit ?? null,
      keys: this.keySources(),
      keyless: { enabled: this.keylessEnabled(), active: this.keylessActive },
    };
  }

  /** Arranca (o reinicia) el servidor y espera a que responda. */
  async start(): Promise<void> {
    if (this.starting) return this.starting;
    this.starting = this.doStart().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  /** Las claves de las cuentas cambiaron: reinicia en un momento (juntando varios cambios seguidos). */
  scheduleSync(delayMs = 1500): void {
    if (this.stopped || !this.available) return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      void this.start().catch(() => {});
    }, delayMs);
  }

  /** Prende o apaga los proveedores sin clave. Se guarda y se aplica en el momento, sin reiniciar. */
  async setKeyless(enabled: boolean): Promise<void> {
    this.saveSettings({ ...this.loadSettings(), keyless: enabled });
    if (this.state === 'running') await this.applyKeyless();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    if (this.keylessTimer) clearTimeout(this.keylessTimer);
    await this.killChild();
    this.state = 'off';
  }

  // --- internos ---

  private async doStart(): Promise<void> {
    if (!this.available) {
      this.state = 'missing';
      this.error = 'Esta instalación de Legion no trae FreeLLMAPI (falta vendor/freellmapi/server.mjs).';
      return;
    }
    await this.killChild();
    if (this.stopped) return;
    mkdirSync(this.dir, { recursive: true });
    this.state = 'starting';
    this.error = null;
    this.unifiedKey = null;
    this.log = [];
    const port = await freePort();
    const secrets = this.loadSecrets();
    this.secrets = secrets;
    this.adminToken = null;
    const dbPath = join(this.dir, 'freeapi.db');

    const child = spawn(this.opts.nodePath ?? process.execPath, [this.serverPath], {
      cwd: this.dir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        // Con el Node de Electron (instalador) el mismo ejecutable tiene que correr como Node.
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        HOST: '127.0.0.1',
        PORT: String(port),
        FREEAPI_DB_PATH: dbPath,
        // Sin .env propio: todo lo decide Legion.
        FREEAPI_ENV_PATH: join(this.dir, 'none.env'),
        ENCRYPTION_KEY: secrets.encryptionKey,
        FREEAPI_CONFIG_JSON: JSON.stringify(this.buildConfig(secrets)),
        // El bundle lo actualiza Legion: FreeLLMAPI no consulta GitHub por versiones nuevas.
        FREELLMAPI_UPDATE_CHECK: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.port = port;
    // En Windows un hijo no muere con el padre: si el daemon se cierra, se lleva a FreeLLMAPI.
    const killOnExit = () => child.kill();
    process.once('exit', killOnExit);
    child.once('exit', () => process.off('exit', killOnExit));
    const keep = (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) if (line.trim()) this.log.push(line);
      if (this.log.length > 200) this.log.splice(0, this.log.length - 200);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      this.unifiedKey = null;
      if (!this.stopped) {
        this.state = 'error';
        this.error = `FreeLLMAPI se cerró (código ${code}). ${this.lastLogLine()}`.trim();
      }
    });

    const deadline = Date.now() + (this.opts.startTimeoutMs ?? 45_000);
    while (Date.now() < deadline) {
      if (this.child !== child) break;
      const key = this.readSetting('unified_api_key');
      if (key) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/v1/models`, {
            headers: { Authorization: `Bearer ${key}` },
            signal: AbortSignal.timeout(3000),
          });
          if (res.ok) {
            this.unifiedKey = key;
            // Antes de aceptar turnos: que los proveedores sin clave queden como eligió el usuario.
            await this.applyKeyless();
            if (this.child !== child) break;
            this.state = 'running';
            this.ensureAccount();
            return;
          }
        } catch {
          // todavía no escucha
        }
      }
      await sleep(400);
    }
    if (this.child === child) {
      this.state = 'error';
      this.error = `FreeLLMAPI no respondió a tiempo. ${this.lastLogLine()}`.trim();
      await this.killChild();
    }
  }

  private async killChild(): Promise<void> {
    if (this.keylessTimer) clearTimeout(this.keylessTimer);
    this.keylessTimer = null;
    const child = this.child;
    if (!child) return;
    this.child = null;
    await new Promise<void>((done) => {
      const timer = setTimeout(done, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        done();
      });
      child.kill();
    });
  }

  /** La línea de error y lo que sigue (el motivo suele venir en la línea siguiente). */
  private lastLogLine(): string {
    const i = this.log.findLastIndex((l) => /error|fail|invalid/i.test(l));
    return i < 0 ? '' : this.log.slice(i, i + 3).map((l) => l.trim()).join(' ');
  }

  /** Clave de cifrado de su base y contraseña de su panel: se generan una vez y quedan cifradas con la SecretBox de Legion. */
  private loadSecrets(): Secrets {
    const file = join(this.dir, 'secrets.enc');
    if (existsSync(file)) {
      try {
        return JSON.parse(this.secretBox.decrypt(readFileSync(file, 'utf8').trim())) as Secrets;
      } catch {
        // Clave de Legion distinta: se arranca de cero (la base vieja queda ilegible para FreeLLMAPI).
      }
    }
    const secrets: Secrets = {
      encryptionKey: randomBytes(32).toString('hex'),
      adminPassword: randomBytes(18).toString('base64url'),
    };
    writeFileSync(file, this.secretBox.encrypt(JSON.stringify(secrets)), { mode: 0o600 });
    return secrets;
  }

  /**
   * Config declarativa: la cuenta del panel (cierra la ventana de alta sin código) y las claves de las cuentas.
   * FreeLLMAPI la aplica en cada arranque sin duplicar.
   */
  private buildConfig(secrets: Secrets): DeclarativeConfig {
    const keys: DeclarativeConfig['keys'] = [];
    const customProviders: DeclarativeConfig['customProviders'] = [];
    for (const agent of this.feedingAccounts()) {
      const apiKey = this.repo.getAgentApiKey(agent.id) ?? undefined;
      const platform = agent.endpointPreset ? PLATFORM_BY_PRESET[agent.endpointPreset] : undefined;
      if (platform && apiKey) keys.push({ platform, key: apiKey, label: `legion:${agent.name}`, enabled: true });
      else if (agent.endpointPreset && CUSTOM_PRESETS.includes(agent.endpointPreset) && agent.baseUrl) {
        customProviders.push({ baseUrl: agent.baseUrl, label: agent.name, ...(apiKey ? { apiKey } : {}) });
      }
    }
    // La config no borra claves: las que Legion pasó antes y ya no están (cuenta borrada o clave cambiada) se apagan.
    const current = new Set(keys.map((k) => `${k.platform}\n${k.key}`));
    for (const old of this.loadPushed()) {
      if (!current.has(`${old.platform}\n${old.key}`)) keys.push({ ...old, label: 'legion:quitada', enabled: false });
    }
    this.savePushed(keys.filter((k) => k.enabled).map(({ platform, key }) => ({ platform, key })));
    return { admin: { email: ADMIN_EMAIL, password: secrets.adminPassword }, keys, customProviders };
  }

  /** Claves que Legion ya le pasó a FreeLLMAPI (cifradas), para apagarlas cuando dejan de estar. */
  private loadPushed(): Array<{ platform: string; key: string }> {
    const file = join(this.dir, 'pushed.enc');
    if (!existsSync(file)) return [];
    try {
      return JSON.parse(this.secretBox.decrypt(readFileSync(file, 'utf8').trim())) as Array<{ platform: string; key: string }>;
    } catch {
      return [];
    }
  }

  private savePushed(list: Array<{ platform: string; key: string }>): void {
    writeFileSync(join(this.dir, 'pushed.enc'), this.secretBox.encrypt(JSON.stringify(list)), { mode: 0o600 });
  }

  private feedingAccounts(): AgentProfile[] {
    return this.repo
      .listAgents()
      .filter((a) => a.endpointPreset && !isFreeLlmApiAccount(a));
  }

  private keySources(): FreeLlmApiKeySource[] {
    const out: FreeLlmApiKeySource[] = [];
    for (const agent of this.feedingAccounts()) {
      const platform = agent.endpointPreset ? PLATFORM_BY_PRESET[agent.endpointPreset] : undefined;
      if (platform && agent.hasApiKey) out.push({ accountId: agent.id, accountName: agent.name, platform });
      else if (agent.endpointPreset && CUSTOM_PRESETS.includes(agent.endpointPreset) && agent.baseUrl) {
        out.push({ accountId: agent.id, accountName: agent.name, platform: 'custom' });
      }
    }
    return out;
  }

  // --- proveedores sin clave ---

  /** Preferencias de Legion sobre su FreeLLMAPI (no son secretas). */
  private loadSettings(): { keyless?: boolean } {
    try {
      return JSON.parse(readFileSync(join(this.dir, 'settings.json'), 'utf8')) as { keyless?: boolean };
    } catch {
      return {};
    }
  }

  private saveSettings(settings: { keyless?: boolean }): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, 'settings.json'), JSON.stringify(settings, null, 2));
  }

  /** Apagados salvo que el usuario los sume: esos proveedores (AI Horde, OVH, Kilo…) ven los prompts. */
  keylessEnabled(): boolean {
    return this.loadSettings().keyless === true;
  }

  /**
   * Deja los proveedores sin clave como eligió el usuario, por la API del panel de FreeLLMAPI (sin tocar su base).
   * En una instalación nueva FreeLLMAPI los suma solo tras su primera sincronización de catálogo: mientras eso
   * esté pendiente se vuelve a aplicar cada pocos segundos.
   */
  private async applyKeyless(attempt = 0): Promise<void> {
    if (this.keylessTimer) clearTimeout(this.keylessTimer);
    this.keylessTimer = null;
    if (!this.child || !this.port) return;
    const on = this.keylessEnabled();
    try {
      if (on) await this.admin('POST', '/api/keys/keyless-available/enable');
      const keys = await this.admin<Array<{ id: number; platform: string; keyless?: boolean; enabled: boolean }>>('GET', '/api/keys');
      const anonymous = keys.filter((k) => k.keyless);
      for (const k of anonymous) {
        if (k.enabled !== on) await this.admin('PATCH', `/api/keys/${k.id}`, { enabled: on });
      }
      this.keylessActive = on ? [...new Set(anonymous.map((k) => k.platform))].sort() : [];
      await this.preferKeyedProviders(new Set(anonymous.map((k) => k.platform)));
    } catch (err) {
      this.log.push(`[legion] no se pudieron ${on ? 'prender' : 'apagar'} los proveedores sin clave: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (this.readSetting('keyless_defaults') === 'pending' && attempt < 120 && !this.stopped) {
      this.keylessTimer = setTimeout(() => void this.applyKeyless(attempt + 1), 5000);
    }
  }

  /**
   * Primero los proveedores con clave: los sin clave (saturados o lentos con los pedidos largos de los CLIs)
   * pasan al final de la cadena de respaldo de FreeLLMAPI, por la API de su panel. No cambia qué está prendido.
   */
  private async preferKeyedProviders(keyless: Set<string>): Promise<void> {
    if (keyless.size === 0) return;
    const rows = await this.admin<FallbackRow[]>('GET', '/api/fallback');
    const next = keyedProvidersFirst(rows, keyless);
    if (next) await this.admin('PUT', '/api/fallback', next);
  }

  /** Pedido a la API del panel de FreeLLMAPI con la cuenta de administración que Legion le configuró. */
  private async admin<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const base = `http://127.0.0.1:${this.port}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!this.adminToken) {
        const login = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: ADMIN_EMAIL, password: this.secrets?.adminPassword }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!login.ok) throw new Error(`login HTTP ${login.status}`);
        this.adminToken = ((await login.json()) as { token?: string }).token ?? null;
        if (!this.adminToken) throw new Error('login sin token');
      }
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.adminToken}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 401) {
        this.adminToken = null;
        continue;
      }
      if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`);
      return (await res.json()) as T;
    }
    throw new Error(`${method} ${path}: sin autorización`);
  }

  /**
   * Un valor de la tabla `settings` de FreeLLMAPI: la clave única que genera al crear su base (no la expone sin
   * iniciar sesión en su panel) y si su alta de proveedores sin clave sigue pendiente. Detalle interno: revisar al
   * actualizar el bundle.
   */
  private readSetting(key: string): string | null {
    const dbPath = join(this.dir, 'freeapi.db');
    if (!existsSync(dbPath)) return null;
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value?: string } | undefined;
        return row?.value || null;
      } finally {
        db.close();
      }
    } catch {
      return null;
    }
  }

  private readVersion(): { version: string; commit: string } | null {
    try {
      return JSON.parse(readFileSync(join(dirname(this.serverPath), 'VERSION.json'), 'utf8')) as { version: string; commit: string };
    } catch {
      return null;
    }
  }

  /** La cuenta "Gratis (FreeLLMAPI)" aparece sola la primera vez que el servidor arranca. */
  private ensureAccount(): void {
    if (this.repo.listAgents().some(isFreeLlmApiAccount)) return;
    this.repo.createAgent({
      id: FREELLMAPI_ACCOUNT_ID,
      name: 'Gratis (FreeLLMAPI)',
      provider: 'qwen',
      model: 'auto',
      // La URL real cambia con el puerto: se resuelve en cada pedido (ver resolveEndpoint en index.ts).
      baseUrl: 'http://127.0.0.1/v1',
      endpointPreset: 'freellmapi',
    });
  }
}
