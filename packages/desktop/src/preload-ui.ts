/**
 * Main-window preload — bridges the agent UI (served over http://localhost:4444)
 * to the Electron main process for app version + auto-update control.
 *
 * The renderer is sandboxed (`contextIsolation: true`, `nodeIntegration: false`).
 * The agent UI feature-detects `window.dominevoAgentApp` and degrades gracefully
 * when opened in a plain browser (where this bridge is absent).
 */
import { contextBridge, ipcRenderer } from 'electron'

interface UpdateState {
  readonly available: boolean
  readonly downloaded: boolean
  readonly version: string | null
  readonly checking: boolean
}

contextBridge.exposeInMainWorld('dominevoAgentApp', {
  // Synchronous one-shot — the app version never changes during a run.
  version: ipcRenderer.sendSync('dominevo:app:get-version-sync') as string,
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke('dominevo:app:get-update-state'),
  onUpdateState: (cb: (state: UpdateState) => void): (() => void) => {
    const listener = (_evt: unknown, state: UpdateState): void => cb(state)
    ipcRenderer.on('dominevo:update-state', listener)
    return () => ipcRenderer.removeListener('dominevo:update-state', listener)
  },
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke('dominevo:app:check-updates'),
  installUpdate: (): void => ipcRenderer.send('dominevo:app:install-update'),
})
