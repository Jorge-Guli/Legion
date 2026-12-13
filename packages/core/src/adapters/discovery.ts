import { spawn, spawnSync } from 'node:child_process';
import { listCodexModels } from './codex.js';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANTIGRAVITY_FALLBACK_MODELS,
  CLAUDE_DEFAULT_MODELS,
  type CliInfo,
  type CliModelOption,
} from '@legion/shared';

function findInPath(names: string[]): string | null {
  const locator = process.platform === 'win32' ? 'where.exe' : 'which';
  for (const name of names) {
    const res = spawnSync(locator, [name], { encoding: 'utf8', windowsHide: true });
    if (res.status === 0 && res.stdout) {
      const candidates = res.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const exe = candidates.find((c) => c.toLowerCase().endsWith('.exe'));
      if (exe && existsSync(exe)) return exe;
      const first = candidates[0];
      if (first && existsSync(first)) return first;
    }
  }
  return null;
}

export type CliProvider = 'antigravity' | 'claude' | 'opencode' | 'codex';

export function resolveExecutable(provider: CliProvider): string | null {
  if (provider === 'antigravity') {
    const found = findInPath(['agy.exe', 'agy']);
    if (found) return found;
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
      const fallback = join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
      if (existsSync(fallback)) return fallback;
    }
    return null;
  }

  if (provider === 'claude') {
    const found = findInPath(['claude.exe', 'claude']);
    if (found) return found;
    if (process.platform === 'win32' && process.env.USERPROFILE) {
      const fallback = join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe');
      if (existsSync(fallback)) return fallback;
    }
    return null;
  }

  if (provider === 'codex') {
    if (process.platform !== 'win32') return findInPath(['codex']);
    // npm instala codex.cmd (wrapper de node) y el codex.exe nativo dentro de node_modules. Se prefiere el
    // nativo: con el .cmd hace falta shell:true y cmd.exe rompe las comillas y llaves de `-c` (MCP de Legion).
    const found = findInPath(['codex.cmd', 'codex.exe', 'codex']);
    if (found && /\.(cmd|ps1)$|[\\/]codex$/i.test(found)) return codexNativeExe(dirname(found)) ?? found;
    return found;
  }

  // opencode: on Windows, npm installs opencode.ps1/opencode.cmd wrapper + native opencode.exe inside node_modules
  if (process.platform === 'win32') {
    const npmCmd = findInPath(['opencode.cmd', 'opencode.ps1', 'opencode']);
    if (npmCmd) {
      const binDir = dirname(npmCmd);
      const nativeExe = join(binDir, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
      if (existsSync(nativeExe)) return nativeExe;
      return npmCmd;
    }
    if (process.env.APPDATA) {
      const nativeExe = join(process.env.APPDATA, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
      if (existsSync(nativeExe)) return nativeExe;
    }
    return null;
  }

  return findInPath(['opencode']);
}

/** codex.exe nativo que instala npm junto al wrapper (paquete opcional por plataforma de @openai/codex). */
function codexNativeExe(binDir: string): string | null {
  const [pkg, triple] = process.arch === 'arm64' ? ['codex-win32-arm64', 'aarch64-pc-windows-msvc'] : ['codex-win32-x64', 'x86_64-pc-windows-msvc'];
  const codexDir = join(binDir, 'node_modules', '@openai', 'codex');
  const candidates = [
    join(codexDir, 'node_modules', '@openai', pkg, 'vendor', triple, 'bin', 'codex.exe'),
    join(binDir, 'node_modules', '@openai', pkg, 'vendor', triple, 'bin', 'codex.exe'),
    join(codexDir, 'vendor', triple, 'codex', 'codex.exe'),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

function getVersion(executablePath: string): string | null {
  const isScript = /\.(cmd|bat|ps1)$/i.test(executablePath);
  const res = spawnSync(executablePath, ['--version'], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    shell: isScript,
  });
  if (res.status !== 0) return null;
  const line = (res.stdout || res.stderr || '').trim().split(/\r?\n/)[0];
  return line || null;
}

export function detectInstalledClis(): CliInfo[] {
  const providers: CliProvider[] = ['antigravity', 'claude', 'opencode', 'codex'];
  const clis: CliInfo[] = providers.map((provider) => {
    const executablePath = resolveExecutable(provider);
    if (!executablePath) {
      return { provider, installed: false, executablePath: null, version: null };
    }
    const version = getVersion(executablePath);
    return { provider, installed: true, executablePath, version };
  });
  // Qwen Code viene con Legion (corre las cuentas de API y la Gratis): no hay que instalarlo.
  const qwenCli = resolveQwenCli();
  clis.push({ provider: 'qwen', installed: Boolean(qwenCli), executablePath: qwenCli, version: qwenCli ? readQwenVersion(qwenCli) : null });
  return clis;
}

/** Qwen Code que baja scripts/fetch-qwen.mjs (en el instalador viene aparte y la app lo indica con LEGION_QWEN_PATH). */
export const DEFAULT_QWEN_CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor', 'qwen', 'node_modules', '@qwen-code', 'qwen-code', 'cli.js');

/** cli.js de Qwen Code, o null si esta instalación no lo trae. */
export function resolveQwenCli(): string | null {
  const path = process.env.LEGION_QWEN_PATH || DEFAULT_QWEN_CLI;
  return existsSync(path) ? path : null;
}

function readQwenVersion(cliPath: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(dirname(cliPath), 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? null;
  } catch {
    return null;
  }
}

export function parseAgyModelsOutput(stdout: string): CliModelOption[] {
  const seen = new Set<string>();
  const models: CliModelOption[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const tabIdx = line.indexOf('\t');
    if (tabIdx <= 0) continue;
    const id = line.slice(0, tabIdx).trim();
    const label = line.slice(tabIdx + 1).trim() || id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, label });
  }
  return models;
}

const OPENCODE_FALLBACK_MODELS: CliModelOption[] = [
  { id: 'auto', label: 'Auto (Free Pool / Failover)' },
  { id: 'opencode/deepseek-v4-pro', label: 'opencode/deepseek-v4-pro' },
  { id: 'opencode/deepseek-v4.1-flash-free', label: 'opencode/deepseek-v4.1-flash-free' },
  { id: 'opencode/deepseek-v4.1-flash', label: 'opencode/deepseek-v4.1-flash' },
  { id: 'opencode/big-pickle', label: 'opencode/big-pickle' },
];

export function parseOpenCodeModelsOutput(stdout: string): CliModelOption[] {
  const seen = new Set<string>();
  const models: CliModelOption[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes('/') || /\s/.test(line)) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    models.push({ id: line, label: line });
  }
  return models;
}

const CLI_MODELS_CACHE_TTL_MS = 5 * 60_000;
let agyModelsCache: { models: CliModelOption[]; live: boolean; expiresAt: number } | null = null;
let opencodeModelsCache: { models: CliModelOption[]; live: boolean; expiresAt: number } | null = null;
let codexModelsCache: { models: CliModelOption[]; live: boolean; expiresAt: number } | null = null;
const CODEX_FALLBACK_MODELS: CliModelOption[] = [{ id: 'default', label: 'Predeterminado de la cuenta' }];

export async function listCliModels(
  provider: CliProvider,
  opts?: { refresh?: boolean }
): Promise<{ models: CliModelOption[]; live: boolean }> {
  if (provider === 'claude') {
    return { models: CLAUDE_DEFAULT_MODELS, live: false };
  }

  const now = Date.now();
  if (provider === 'codex') {
    if (!opts?.refresh && codexModelsCache && codexModelsCache.expiresAt > now) {
      return { models: codexModelsCache.models, live: codexModelsCache.live };
    }
    const exe = resolveExecutable('codex');
    const models = exe ? await listCodexModels(exe).catch(() => CODEX_FALLBACK_MODELS) : CODEX_FALLBACK_MODELS;
    const live = models.length > 1;
    codexModelsCache = { models, live, expiresAt: now + (live ? CLI_MODELS_CACHE_TTL_MS : 30_000) };
    return { models, live };
  }
  if (provider === 'opencode') {
    if (!opts?.refresh && opencodeModelsCache && opencodeModelsCache.expiresAt > now) {
      return { models: opencodeModelsCache.models, live: opencodeModelsCache.live };
    }
    const ocExe = resolveExecutable('opencode');
    if (ocExe) {
      try {
        const out = await spawnCommand(ocExe, ['models'], {
          cwd: process.cwd(),
          timeoutMs: 10_000,
        });
        const parsed = parseOpenCodeModelsOutput(out.stdout);
        if (parsed.length > 0) {
          const prioritized = parsed
            .filter(
              (m) =>
                m.id.startsWith('deepseek/') ||
                m.id.startsWith('opencode/') ||
                m.id.startsWith('ollama/')
            )
            .slice(0, 40);
          const merged = [
            { id: 'auto', label: 'Auto (Free Pool / Failover)' },
            ...(prioritized.length > 0 ? prioritized : parsed.slice(0, 40)),
          ];
          opencodeModelsCache = { models: merged, live: true, expiresAt: now + CLI_MODELS_CACHE_TTL_MS };
          return { models: merged, live: true };
        }
      } catch {
        // Fall back to curated OpenCode list
      }
    }
    opencodeModelsCache = { models: OPENCODE_FALLBACK_MODELS, live: false, expiresAt: now + 30_000 };
    return { models: OPENCODE_FALLBACK_MODELS, live: false };
  }

  if (!opts?.refresh && agyModelsCache && agyModelsCache.expiresAt > now) {
    return { models: agyModelsCache.models, live: agyModelsCache.live };
  }

  const executable = resolveExecutable('antigravity');
  if (!executable) {
    return { models: ANTIGRAVITY_FALLBACK_MODELS, live: false };
  }

  try {
    const out = await spawnCommand(executable, ['models'], {
      cwd: process.cwd(),
      timeoutMs: 10_000,
    });
    const parsed = parseAgyModelsOutput(out.stdout);
    if (parsed.length > 0) {
      agyModelsCache = { models: parsed, live: true, expiresAt: now + CLI_MODELS_CACHE_TTL_MS };
      return { models: parsed, live: true };
    }
  } catch {
    // Fall back to curated Antigravity model list
  }

  agyModelsCache = {
    models: ANTIGRAVITY_FALLBACK_MODELS,
    live: false,
    expiresAt: now + 30_000,
  };
  return { models: ANTIGRAVITY_FALLBACK_MODELS, live: false };
}

export async function listAllCliModels(refresh = false): Promise<{
  antigravity: CliModelOption[];
  claude: CliModelOption[];
  opencode: CliModelOption[];
  codex: CliModelOption[];
}> {
  const [antigravity, claude, opencode, codex] = await Promise.all([
    listCliModels('antigravity', { refresh }),
    listCliModels('claude', { refresh }),
    listCliModels('opencode', { refresh }),
    listCliModels('codex', { refresh }),
  ]);
  return {
    antigravity: antigravity.models,
    claude: claude.models,
    opencode: opencode.models,
    codex: codex.models,
  };
}

export interface ProcessOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface InteractiveProcess {
  /** Escribe una línea en stdin del CLI. */
  writeLine(line: string): void;
  /** Cierra stdin (el CLI termina cuando no espera más entrada). */
  end(): void;
  /** Termina el proceso (CLIs que siguen vivos después del turno, como los servidores ACP). */
  kill(): void;
  /** Se resuelve cuando el proceso termina, con toda la salida acumulada. */
  done: Promise<ProcessOutput>;
}

/**
 * Como spawnCommand, pero con stdin abierto y la salida línea por línea: para CLIs que dialogan
 * durante el turno (p. ej. pedidos de permiso por stdio).
 */
export function spawnInteractive(
  command: string,
  args: string[],
  opts: { cwd: string; env?: Record<string, string | undefined>; signal?: AbortSignal },
  onLine: (line: string) => void
): InteractiveProcess {
  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  const child = spawn(command, args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    shell: isWinCmd,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    signal: opts.signal,
  });

  let stdout = '';
  let stderr = '';
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) onLine(line);
    }
  });
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  // Si el CLI ya cerró stdin, escribir no debe tumbar el daemon.
  child.stdin.on('error', () => undefined);

  const done = new Promise<ProcessOutput>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      const rest = buffer.trim();
      if (rest) onLine(rest);
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });
  });

  return {
    writeLine: (line) => {
      if (!child.stdin.destroyed && child.stdin.writable) child.stdin.write(`${line}\n`);
    },
    end: () => {
      if (!child.stdin.destroyed) child.stdin.end();
    },
    kill: () => {
      if (child.exitCode === null && !child.killed) child.kill();
    },
    done,
  };
}

export function spawnCommand(
  command: string,
  args: string[],
  opts: { cwd: string; env?: Record<string, string | undefined>; signal?: AbortSignal; timeoutMs?: number }
): Promise<ProcessOutput> {
  return new Promise((resolve, reject) => {
    const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      shell: isWinCmd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: opts.signal,
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });

    let timer: NodeJS.Timeout | undefined;
    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill('SIGTERM');
      }, opts.timeoutMs);
    }

    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });
  });
}
