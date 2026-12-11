/// <reference types="vite/client" />

export interface LegionBridge {
  apiUrl: string;
  wsUrl: string;
  selectFolder: () => Promise<string | null>;
  openInEditor: (path: string, editor?: 'code' | 'agy' | 'explorer') => Promise<void>;
  loginClaudeProfile: (configDir: string) => Promise<void>;
  loginCodexProfile: (codexHome: string) => Promise<void>;
}

declare global {
  interface Window {
    legion: LegionBridge;
  }
}
