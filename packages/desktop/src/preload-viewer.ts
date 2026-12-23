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
  type DesktopAppViewBounds,
  type DesktopAppViewRefusal,
  type DesktopAppViewState,
  type DesktopAuthSessionResult,
  type DesktopBrowseHubsResult,
  type DesktopForgetCertificateResult,
  type DesktopHoldableKey,
  type DesktopHubFileRequest,
  type DesktopHubFileResult,
  type DesktopInstallUpdateResult,
  type DesktopUpdateStatus,
  type DesktopOpenAppViewRequest,
  type DesktopOpenAppViewResult,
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
  cancelAuthSession: (): Promise<void> => ipcRenderer.invoke(VIEWER_IPC.cancelAuthSession),
  migratedHubUrls: (): Promise<readonly string[]> => ipcRenderer.invoke(VIEWER_IPC.migratedHubUrls),
  ackMigratedHubUrls: (): Promise<void> => ipcRenderer.invoke(VIEWER_IPC.ackMigratedHubUrls),
  openAppView: (request: DesktopOpenAppViewRequest): Promise<DesktopOpenAppViewResult> =>
    ipcRenderer.invoke(VIEWER_IPC.openAppView, request),
  setAppViewBounds: (
    viewId: string,
    bounds: DesktopAppViewBounds,
  ): Promise<DesktopAppViewRefusal | null> =>
    ipcRenderer.invoke(VIEWER_IPC.setAppViewBounds, viewId, bounds),
  closeAppView: (viewId: string): Promise<void> =>
    ipcRenderer.invoke(VIEWER_IPC.closeAppView, viewId),
  appVersion: (): Promise<string> => ipcRenderer.invoke(VIEWER_IPC.appVersion),
  updateStatus: (): Promise<DesktopUpdateStatus> => ipcRenderer.invoke(VIEWER_IPC.updateStatus),
  forgetHubCertificate: (origin: string): Promise<DesktopForgetCertificateResult> =>
    ipcRenderer.invoke(VIEWER_IPC.forgetHubCertificate, origin),
  installUpdate: (): Promise<DesktopInstallUpdateResult> =>
    ipcRenderer.invoke(VIEWER_IPC.installUpdate),
  holdKeys: (keys: readonly DesktopHoldableKey[]): Promise<readonly DesktopHoldableKey[]> =>
    ipcRenderer.invoke(VIEWER_IPC.holdKeys, keys),
  downloadHubFile: (request: DesktopHubFileRequest): Promise<DesktopHubFileResult> =>
    ipcRenderer.invoke(VIEWER_IPC.downloadHubFile, request),
  onUpdateStatus: (listener: (status: DesktopUpdateStatus) => void): (() => void) => {
    const handler = (_event: unknown, status: DesktopUpdateStatus): void => listener(status)
    ipcRenderer.on(VIEWER_IPC.updateStatusChanged, handler)
    return () => {
      ipcRenderer.removeListener(VIEWER_IPC.updateStatusChanged, handler)
    }
  },
  onAppViewState: (
    listener: (viewId: string, state: DesktopAppViewState) => void,
  ): (() => void) => {
    const handler = (_event: unknown, viewId: string, state: DesktopAppViewState): void =>
      listener(viewId, state)
    ipcRenderer.on(VIEWER_IPC.appViewState, handler)
    return () => {
      ipcRenderer.removeListener(VIEWER_IPC.appViewState, handler)
    }
  },
}

contextBridge.exposeInMainWorld(VIEWER_BRIDGE_GLOBAL, bridge)
