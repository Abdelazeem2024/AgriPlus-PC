export type UpdateState = {
  phase: 'disabled' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing';
  version?: string | null;
  banner?: boolean;
  percent?: number;
  autoUpdate?: boolean;
  error?: string | null;
};
export type DesktopUpdates = {
  state: () => Promise<UpdateState>;
  check: () => Promise<UpdateState>;
  dismiss: () => Promise<UpdateState>;
  download: () => Promise<UpdateState>;
  install: () => Promise<UpdateState>;
  approve: () => Promise<UpdateState>;
  setAutoUpdate: (enabled: boolean) => Promise<UpdateState>;
  online: () => void;
  onState: (callback: (state: UpdateState) => void) => () => void;
  onInstallFlush: (callback: () => Promise<boolean>) => () => void;
};

export function getDesktopUpdates(): DesktopUpdates | undefined {
  if (typeof window === 'undefined') return;
  const api = window.electronAPI?.desktopUpdates;
  if (!api || typeof api.state !== 'function' || typeof api.onState !== 'function' ||
    typeof api.onInstallFlush !== 'function') return;
  return api;
}
