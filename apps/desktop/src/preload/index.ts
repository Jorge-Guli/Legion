import { contextBridge, ipcRenderer } from 'electron';

// Mismo puerto que el proceso principal (LEGION_PORT para una copia de prueba).
const port = process.env.LEGION_PORT || '4780';

const legionApi = {
  apiUrl: `http://127.0.0.1:${port}`,
  wsUrl: `ws://127.0.0.1:${port}/ws`,
  selectFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:selectFolder'),
  openInEditor: (path: string, editor?: 'code' | 'agy' | 'explorer'): Promise<void> =>
    ipcRenderer.invoke('shell:openInEditor', path, editor),
  loginClaudeProfile: (configDir: string): Promise<void> =>
    ipcRenderer.invoke('auth:loginClaudeProfile', configDir),
  loginCodexProfile: (codexHome: string): Promise<void> => ipcRenderer.invoke('auth:loginCodexProfile', codexHome),
};

contextBridge.exposeInMainWorld('legion', legionApi);
