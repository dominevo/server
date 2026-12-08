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
import type { AppViewHandle, AppViewEvents, AppViewHost } from './app-view'
import { installCertificateTrust } from './cert-trust'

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
  readonly log: (message: string) => void
}

export function createElectronAppViewHost(deps: ElectronAppViewDeps): AppViewHost {
  const trustedPartitions = new Set<string>()

  const ensureTrust = (partition: string): void => {
    if (trustedPartitions.has(partition)) return
    trustedPartitions.add(partition)
    installCertificateTrust(session.fromPartition(partition), {
      pinnedFingerprint: (hostname) => deps.pinFor(hostname),
      onDecision: (decision, hostname, result) =>
        deps.log(`[viewer] app view certificate ${hostname}: ${decision.reason} (${result})`),
      // A refusal here is final: the trust dialog belongs to prepareHub, not to a framed page.
      onRejected: () => undefined,
    })
  }

  return {
    contentSize: () => {
      const win = deps.window()
      if (win === null || win.isDestroyed()) return null
      const [width, height] = win.getContentSize()
      return { width, height }
    },
    createView: (partition: string, bounds: DesktopAppViewBounds): AppViewHandle => {
      ensureTrust(partition)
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
        wire: (events: AppViewEvents) => {
          const guard = (event: {
            url: string
            isMainFrame: boolean
            preventDefault: () => void
          }): void => {
            if (!events.onNavigate(event.url, event.isMainFrame)) event.preventDefault()
          }
          contents.on('will-navigate', guard)
          contents.on('will-redirect', guard)
          contents.on('will-frame-navigate', guard)
          contents.setWindowOpenHandler(({ url }) => {
            events.onOpenWindow(url)
            return { action: 'deny' }
          })
          contents.on('did-finish-load', () => events.onLoaded(contents.getURL()))
          contents.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
            // -3 is a navigation the policy (or a redirect hop) aborted, not a failed page.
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
