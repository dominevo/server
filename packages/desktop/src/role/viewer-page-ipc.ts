/**
 * The bridge handlers only the bundle's own page may call: keeping keys from the
 * menu (`key-hold.ts`) and saving a hub file (`hub-file-download.ts`).
 *
 * Both act for the operator sitting at the window, so a document of the bundle
 * is not enough: the caller must be the window's TOP frame. A frame inside the
 * page, whatever it shows, gets the refusal. Electron-free: the IPC registry and
 * the sender frame are ports, so both gates are specced.
 */
import {
  VIEWER_IPC,
  type DesktopHoldableKey,
  type DesktopHubFileResult,
} from '@dominevo/viewer-bridge'
import { isViewerPageUrl } from './viewer-protocol'

/** The part of the frame that sent an IPC message read here. */
export interface PageSenderFrame {
  readonly url: string
  /** The frame this one is nested in; `null` for the window's top frame. */
  readonly parent: unknown
}

/** The top frame of the window, showing a document of the bundle. */
export function isBundleTopFrame(frame: PageSenderFrame | null | undefined): boolean {
  if (frame === null || frame === undefined) return false
  return frame.parent === null && isViewerPageUrl(frame.url)
}

export type PageIpcListener<E> = (event: E, payload: unknown) => unknown

export interface PageIpcRegistry<E> {
  handle(channel: string, listener: PageIpcListener<E>): void
}

export interface ViewerPageIpcDeps<E> {
  readonly ipc: PageIpcRegistry<E>
  readonly senderFrame: (event: E) => PageSenderFrame | null | undefined
  readonly holdKeys: (raw: unknown) => readonly DesktopHoldableKey[]
  readonly downloadHubFile: (raw: unknown) => Promise<DesktopHubFileResult>
  readonly log: (message: string) => void
}

export function registerViewerPageIpc<E>(deps: ViewerPageIpcDeps<E>): void {
  const allowed = (event: E, what: string): boolean => {
    if (isBundleTopFrame(deps.senderFrame(event))) return true
    deps.log(`[viewer] ${what} from a frame that is not the bundle's page refused`)
    return false
  }
  deps.ipc.handle(VIEWER_IPC.holdKeys, (event, keys): readonly DesktopHoldableKey[] =>
    allowed(event, 'held keys') ? deps.holdKeys(keys) : [],
  )
  deps.ipc.handle(
    VIEWER_IPC.downloadHubFile,
    async (event, request): Promise<DesktopHubFileResult> =>
      allowed(event, 'hub file')
        ? deps.downloadHubFile(request)
        : { status: 'refused', reason: 'not-allowed' },
  )
}
