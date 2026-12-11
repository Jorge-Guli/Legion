import { type ChildProcess, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';

const currentDir = dirname(fileURLToPath(import.meta.url));

// LEGION_PORT y LEGION_DATA_DIR permiten correr una segunda copia (pruebas) sin tocar la de todos los días.
const PORT = Number(process.env.LEGION_PORT) || 4780;
const API_URL = `http://127.0.0.1:${PORT}`;

// Los archivos propios de Electron (caché, preferencias) van en una subcarpeta de los datos de Legion,
// no mezclados con legion.db.
const dataRoot = process.env.LEGION_DATA_DIR || join(app.getPath('appData'), 'Legion');
app.setPath('userData', join(dataRoot, 'electron'));
const HEALTH_URL = `${API_URL}/api/health`;

let daemonChild: ChildProcess | null = null;
let mainWindow: BrowserWindow | null = null;

async function isCoreHealthy(): Promise<boolean> {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Daemon de Legion: en el instalador viene empaquetado en resources/core/cli.mjs (scripts/build-core.mjs);
 * en desarrollo se usa packages/core/dist/cli.js del repo.
 */
function resolveCoreCliPath(): string | null {
  if (app.isPackaged) {
    const packaged = join(process.resourcesPath, 'core', 'cli.mjs');
    return existsSync(packaged) ? packaged : null;
  }
  const candidates = [
    resolve(currentDir, '../../../../packages/core/dist/cli.js'),
    resolve(app.getAppPath(), '../../packages/core/dist/cli.js'),
    resolve(process.cwd(), 'packages/core/dist/cli.js'),
    resolve(process.cwd(), '../../packages/core/dist/cli.js'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function ensureCoreDaemon(): Promise<void> {
  if (await isCoreHealthy()) return;

  const cliPath = resolveCoreCliPath();
  if (!cliPath) {
    console.warn('[legion-desktop] No se encontró el daemon (core/cli.mjs o packages/core/dist/cli.js); iniciando sin él.');
    return;
  }

  // El daemon corre con el Node que trae Electron: no hace falta Node instalado.
  // Su salida (y la de FreeLLMAPI) queda en <datos de Legion>/logs/core.log.
  const logDir = join(dataRoot, 'logs');
  mkdirSync(logDir, { recursive: true });
  const log = createWriteStream(join(logDir, 'core.log'), { flags: 'a' });
  log.write(`\n--- ${new Date().toISOString()} ${cliPath}\n`);
  daemonChild = spawn(process.execPath, [cliPath], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      LEGION_HOST: '127.0.0.1',
      LEGION_PORT: String(PORT),
      ...(app.isPackaged
        ? {
            LEGION_FREELLMAPI_PATH: join(process.resourcesPath, 'freellmapi', 'server.mjs'),
            LEGION_QWEN_PATH: join(process.resourcesPath, 'qwen', 'cli.js'),
          }
        : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  daemonChild.stdout?.pipe(log, { end: false });
  daemonChild.stderr?.on('data', (chunk: Buffer) => {
    log.write(chunk);
    console.error('[legion-core]', chunk.toString().trim());
  });

  daemonChild.on('exit', () => {
    daemonChild = null;
    log.end();
  });

  for (let i = 0; i < 25; i++) {
    if (await isCoreHealthy()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
}

function stopCoreDaemon(): void {
  const child = daemonChild;
  daemonChild = null;
  if (!child || child.killed || child.pid === undefined) return;
  if (process.platform === 'win32') {
    // kill() en Windows termina solo ese proceso y dejaría vivo a FreeLLMAPI (hijo del daemon): se cierra el árbol.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  child.kill();
}

function resolvePreloadPath(): string {
  const mjsPath = join(currentDir, '../preload/index.mjs');
  if (existsSync(mjsPath)) return mjsPath;
  return join(currentDir, '../preload/index.js');
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#09090b',
    title: 'Legion — Mission Control',
    autoHideMenuBar: true,
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  if (rendererUrl) {
    void win.loadURL(rendererUrl);
  } else {
    void win.loadFile(join(currentDir, '../renderer/index.html'));
  }

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle('dialog:selectFolder', async () => {
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory'],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    'shell:openInEditor',
    async (_event, targetPath: string, editor: 'code' | 'agy' | 'explorer' = 'explorer') => {
      if (!targetPath) return;
      if (editor === 'code' || editor === 'agy') {
        const child = spawn(editor, [targetPath], {
          shell: process.platform === 'win32',
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
        return;
      }
      await shell.openPath(targetPath);
    }
  );

  ipcMain.handle('auth:loginClaudeProfile', async (_event, configDir: string) => {
    const resolvedDir = configDir.trim();
    if (!resolvedDir) {
      throw new Error('La ruta CLAUDE_CONFIG_DIR es obligatoria.');
    }
    mkdirSync(resolvedDir, { recursive: true });

    const env = {
      ...process.env,
      CLAUDE_CONFIG_DIR: resolvedDir,
    };

    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', 'cmd', '/k', 'claude'], {
        env,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return;
    }

    const child = spawn('claude', [], {
      env,
      shell: true,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  });

  // Login de Codex en una terminal: con CODEX_HOME si la cuenta usa un perfil aislado, o ~/.codex si no.
  ipcMain.handle('auth:loginCodexProfile', async (_event, codexHome: string) => {
    const resolvedDir = codexHome.trim();
    if (resolvedDir) mkdirSync(resolvedDir, { recursive: true });
    const env = { ...process.env, ...(resolvedDir ? { CODEX_HOME: resolvedDir } : {}) };
    const child =
      process.platform === 'win32'
        ? spawn('cmd.exe', ['/c', 'start', 'cmd', '/k', 'codex login'], { env, detached: true, stdio: 'ignore' })
        : spawn('codex', ['login'], { env, shell: true, detached: true, stdio: 'ignore' });
    child.unref();
  });
}

// Una sola ventana de Legion: abrirla de nuevo enfoca la que ya está.
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

app.whenReady().then(async () => {
  if (!singleInstance) return;
  registerIpcHandlers();
  await ensureCoreDaemon();
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  stopCoreDaemon();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    stopCoreDaemon();
    app.quit();
  }
});
