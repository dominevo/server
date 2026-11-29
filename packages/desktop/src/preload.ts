/**
 * Setup window preload script.
 *
 * The renderer is sandboxed (`contextIsolation: true`, `nodeIntegration: false`)
 * so it can't reach Node APIs. We expose a tiny typed bridge via
 * `contextBridge` for the setup form to push the chosen config to
 * the main process via IPC.
 */
import { contextBridge, ipcRenderer } from 'electron'

interface SetupPayload {
  role: 'hub' | 'agent' | 'viewer'
  hubMode: 'auto' | 'manual'
  hubAddress: string
  agentName: string
  hubPort: number
  /** Viewer role only: the full hub URL its window will load. */
  viewerHubUrl: string
}

interface HubSuggestion {
  url: string
  label: string
  hubId: string | null
  version: string | null
}

type HubSuggestionsResult =
  | { status: 'found'; hubs: HubSuggestion[] }
  | { status: 'none' }
  | { status: 'error'; message: string }

contextBridge.exposeInMainWorld('dominevoSetup', {
  save: (data: SetupPayload): Promise<void> => ipcRenderer.invoke('dominevo:setup:save', data),
  /** Viewer setup page: the hubs mDNS finds on this network (bounded, never throws). */
  browseHubs: (): Promise<HubSuggestionsResult> => ipcRenderer.invoke('dominevo:setup:browse-hubs'),
  cancel: (): Promise<void> => ipcRenderer.invoke('dominevo:setup:cancel'),
})
