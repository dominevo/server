/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- Electron types not resolved by eslint */
/**
 * The Electron half of a framed hub app: a `WebContentsView` attached to the
 * viewer window, on the hub's own persisted partition, with NO preload,
 * context isolation and the sandbox on. The rules live in `app-view.ts`.
 */
import type { DesktopAppViewBounds, DesktopAppViewState } from '@dominevo/viewer-bridge'
import { VIEWER_IPC } from '@dominevo/viewer-bridge'
import type { WebContentsView as ViewInstance } from 'electron'
import { session, shell, WebContentsView } from 'electron'
import type { AppViewHandle, AppViewEvents, AppViewHost, AppViewTarget } from './app-view'
import { decideAppViewPermission } from './app-view-policy'
import { installCertificateTrust } from './cert-trust'
import { isSameOriginDownload, SessionDownloads } from './hub-download'

/** The part of the viewer's BrowserWindow a framed view needs. */
export interface AppViewWindow {
  isDestroyed(): boolean
  getContentSize(): number[]
  readonly contentView: {
    addChildView(view: ViewInstance): void
    removeChildView(view: ViewInstance): void
  }
  readonly webContents: { send(channel: string, ...args: unknown[]): void }
}

export interface ElectronAppViewDeps {
  readonly window: () => AppViewWindow | null
  readonly pinFor: (hostname: string) => string | null
  /** The folder a save dialog opens in. */
  readonly downloadsDir: () => string
  readonly log: (message: string) => void
}

export function createElectronAppViewHost(deps: ElectronAppViewDeps): AppViewHost {
  const downloadsByPartition = new Map<string, SessionDownloads>()

  /** Once per partition: permissions, certificate trust and the download naming of that hub. */
  const ensureTrust = (partition: string, hubOrigin: string): SessionDownloads => {
    const known = downloadsByPartition.get(partition)
    if (known !== undefined) return known
    const ses = session.fromPartition(partition)
    // Whatever the page downloads is saved through the system dialog, from any
    // origin, as before; only the proposed name and the log line are the shell's.
    const downloads = new SessionDownloads({
      downloadsDir: deps.downloadsDir,
      onNotAFile: () => deps.log('[viewer] app view window.open refused: a page, not a file'),
      log: deps.log,
    })
    downloads.attach(ses)
    downloadsByPartition.set(partition, downloads)
    // Default deny: a framed hub page gets no camera, microphone, notifications,
    // location, HID or screen capture; only the two harmless ones, on its own origin.
    ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
      const allowed = decideAppViewPermission(permission, details.requestingUrl, hubOrigin)
      if (!allowed) deps.log(`[viewer] app view permission ${permission} denied for ${hubOrigin}`)
      callback(allowed)
    })
    ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
      const allowed = decideAppViewPermission(permission, requestingOrigin, hubOrigin)
      if (!allowed)
        deps.log(`[viewer] app view permission check ${permission} denied for ${hubOrigin}`)
      return allowed
    })
    installCertificateTrust(ses, {
      pinnedFingerprint: (hostname) => deps.pinFor(hostname),
      onDecision: (decision, hostname, result) =>
        deps.log(`[viewer] app view certificate ${hostname}: ${decision.reason} (${result})`),
      // A refusal here is final: the trust dialog belongs to prepareHub, not to a framed page.
      onRejected: () => undefined,
    })
    return downloads
  }

  return {
    contentSize: () => {
      const win = deps.window()
      if (win === null || win.isDestroyed()) return null
      const [width, height] = win.getContentSize()
      return { width, height }
    },
    createView: ({ partition, hubOrigin, bounds }: AppViewTarget): AppViewHandle => {
      const downloads = ensureTrust(partition, hubOrigin)
      const win = deps.window()
      const view = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          partition,
        },
      })
      view.setBounds(roundBounds(bounds))
      win?.contentView.addChildView(view)
      const contents = view.webContents
      return {
        load: (url) => contents.loadURL(url),
        setBounds: (next) => view.setBounds(roundBounds(next)),
        destroy: () => {
          const owner = deps.window()
          if (owner !== null && !owner.isDestroyed()) owner.contentView.removeChildView(view)
          if (!contents.isDestroyed()) contents.close()
        },
        // A `window.open` on the view's own hub: the partition holds that hub's
        // cookie, so the view's own web contents fetch it. Any other address is
        // not this view's to fetch.
        download: (url) => {
          if (!isSameOriginDownload(url, hubOrigin)) return false
          downloads.start(url, (own) => contents.downloadURL(own))
          return true
        },
        wire: (events: AppViewEvents) => {
          // A main-frame navigation reaches `will-navigate` (and `will-redirect` for a hop);
          // `will-frame-navigate` also fires for the main frame, so it judges sub-frames only.
          contents.on('will-navigate', (event) => {
            if (!events.onNavigate(event.url, true)) event.preventDefault()
          })
          contents.on('will-redirect', (event) => {
            if (!events.onRedirect(event.url)) event.preventDefault()
          })
          contents.on('will-frame-navigate', (event) => {
            if (event.isMainFrame) return
            if (!events.onNavigate(event.url, false)) event.preventDefault()
          })
          contents.setWindowOpenHandler(({ url }) => {
            events.onOpenWindow(url)
            return { action: 'deny' }
          })
          contents.on('did-navigate', (_e, _url, httpResponseCode) =>
            events.onResponse(httpResponseCode),
          )
          contents.on('did-finish-load', () => events.onLoaded(contents.getURL()))
          contents.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
            // -3 is a navigation the policy aborted; the manager already reported it.
            if (isMainFrame && code !== -3) events.onFailed(`${description} (${code})`)
          })
        },
      }
    },
    openExternal: (url) => void shell.openExternal(url),
    notify: (viewId: string, state: DesktopAppViewState) => {
      const win = deps.window()
      if (win !== null && !win.isDestroyed()) {
        win.webContents.send(VIEWER_IPC.appViewState, viewId, state)
      }
    },
    log: deps.log,
  }
}

function roundBounds(bounds: DesktopAppViewBounds): DesktopAppViewBounds {
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  }
}

/** The minimal emitter of the viewer window's web contents. */
export interface ViewerContentsEvents {
  on(
    event: 'did-start-navigation',
    listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void,
  ): unknown
  on(event: 'render-process-gone', listener: () => void): unknown
}

/**
 * A viewer renderer that reloads, navigates away or crashes can no longer close its
 * views, so every view it opened is closed here (otherwise they would exhaust the
 * view limit).
 */
export function closeViewsWhenViewerResets(
  contents: ViewerContentsEvents,
  closeAll: () => void,
): void {
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) closeAll()
  })
  contents.on('render-process-gone', () => closeAll())
}
