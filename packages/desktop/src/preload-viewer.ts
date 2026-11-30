/**
 * Preload of the bundled viewer's window — defines `window.dominevoDesktop`.
 *
 * The page is the shell's own bundle (`dominevo-viewer://app`), but the bridge
 * is still kept to the smallest useful surface: it can ask the shell to find
 * hubs, to make a hub reachable (the shell raises the trust dialog itself and
 * the page only sees the outcome) and to run a sign-in window. There is NO
 * method that accepts a certificate or writes a pin — a guard spec pins the
 * exact keys (`viewer-bridge-keys.test.ts`).
 */
import {
  DESKTOP_BRIDGE_API,
  VIEWER_BRIDGE_GLOBAL,
  VIEWER_IPC,
  type DesktopAuthSessionResult,
  type DesktopBrowseHubsResult,
  type DesktopPrepareHubResult,
  type DesktopViewerBridge,
} from '@dominevo/viewer-bridge'
import { contextBridge, ipcRenderer } from 'electron'

const shellVersion = String(ipcRenderer.sendSync(VIEWER_IPC.shellVersion))

const bridge: DesktopViewerBridge = {
  bridgeApi: DESKTOP_BRIDGE_API,
  shellVersion,
  browseHubs: (): Promise<DesktopBrowseHubsResult> => ipcRenderer.invoke(VIEWER_IPC.browseHubs),
  prepareHub: (url: string): Promise<DesktopPrepareHubResult> =>
    ipcRenderer.invoke(VIEWER_IPC.prepareHub, url),
  openAuthSession: (startUrl: string): Promise<DesktopAuthSessionResult> =>
    ipcRenderer.invoke(VIEWER_IPC.openAuthSession, startUrl),
  migratedHubUrls: (): Promise<readonly string[]> => ipcRenderer.invoke(VIEWER_IPC.migratedHubUrls),
  ackMigratedHubUrls: (): Promise<void> => ipcRenderer.invoke(VIEWER_IPC.ackMigratedHubUrls),
}

contextBridge.exposeInMainWorld(VIEWER_BRIDGE_GLOBAL, bridge)
