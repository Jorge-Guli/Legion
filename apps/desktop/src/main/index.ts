import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';

const currentDir = dirname(fileURLToPath(import.meta.url));

const API_URL = 'http://127.0.0.1:4780';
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

function resolveCoreCliPath(): string | null {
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
    console.warn('[legion-desktop] No se encontró packages/core/dist/cli.js; iniciando sin daemon embebido.');
    return;
  }

  daemonChild = spawn('node', [cliPath], {
    env: {
      ...process.env,
      LEGION_HOST: '127.0.0.1',
      LEGION_PORT: '4780',
    },
    stdio: 'pipe',
    windowsHide: true,
  });

  daemonChild.stderr?.on('data', (chunk: Buffer) => {
    console.error('[legion-core]', chunk.toString().trim());
  });

  daemonChild.on('exit', () => {
    daemonChild = null;
  });

  for (let i = 0; i < 25; i++) {
    if (await isCoreHealthy()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
}

function stopCoreDaemon(): void {
  if (daemonChild && !daemonChild.killed) {
    daemonChild.kill();
    daemonChild = null;
  }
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

app.whenReady().then(async () => {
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
