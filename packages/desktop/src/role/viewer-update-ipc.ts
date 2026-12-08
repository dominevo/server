/**
 * The bridge's version and update handlers (bridge API 3). Electron-free: the
 * IPC registry, the trust decision and the updater are ports, so the gate and
 * the answer shapes are specced. The trust gate is the same one every other
 * handler of the bundled viewer uses — only a page of the bundle gets an answer.
 */
import {
  VIEWER_IPC,
  type DesktopInstallUpdateResult,
  type DesktopUpdateStatus,
} from '@dominevo/viewer-bridge'

export interface UpdateIpcRegistry<E> {
  handle(channel: string, listener: (event: E) => unknown): void
}

export interface ViewerUpdateIpcDeps<E> {
  readonly ipc: UpdateIpcRegistry<E>
  readonly trusted: (event: E) => boolean
  readonly appVersion: () => string
  readonly updateStatus: () => DesktopUpdateStatus
  readonly installUpdate: () => DesktopInstallUpdateResult
  readonly log: (line: string) => void
}

export function registerViewerUpdateIpc<E>(deps: ViewerUpdateIpcDeps<E>): void {
  deps.ipc.handle(VIEWER_IPC.appVersion, (event): string =>
    deps.trusted(event) ? deps.appVersion() : '',
  )
  deps.ipc.handle(
    VIEWER_IPC.updateStatus,
    (event): DesktopUpdateStatus =>
      deps.trusted(event) ? deps.updateStatus() : { state: 'error', reason: 'refused' },
  )
  deps.ipc.handle(VIEWER_IPC.installUpdate, (event): DesktopInstallUpdateResult => {
    if (!deps.trusted(event)) return { status: 'failed', message: 'refused' }
    const result = deps.installUpdate()
    deps.log(`[viewer] install update requested: ${result.status}`)
    return result
  })
}
