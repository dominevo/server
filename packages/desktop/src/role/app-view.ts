/**
 * The framed hub apps: a view over the viewer window, bound to ONE hub's own
 * session partition, that loads the hub's one-time handoff and then the app page.
 *
 * This module is the registry and the rules; it has no Electron import. The view
 * itself is made by an injected host (`app-view-electron.ts`), which attaches no
 * preload, so the hub's page never sees the bridge, and the renderer only ever
 * holds a view id, never a token or a cookie.
 */
import type {
  DesktopAppViewBounds,
  DesktopAppViewRefusal,
  DesktopAppViewState,
  DesktopOpenAppViewResult,
} from '@dominevo/viewer-bridge'
import {
  appViewPartition,
  boundsInside,
  classifyAppViewNavigation,
  judgeOpenRequest,
  MAX_APP_VIEWS,
  parseBounds,
} from './app-view-policy'

export interface AppViewTarget {
  readonly partition: string
  readonly hubOrigin: string
  readonly bounds: DesktopAppViewBounds
}

/** What the manager needs from one live view. */
export interface AppViewHandle {
  load(url: string): Promise<void>
  setBounds(bounds: DesktopAppViewBounds): void
  /** Release the view and its web contents. */
  destroy(): void
  /** Wire the page's events; every callback may fire any number of times. */
  wire(events: AppViewEvents): void
  /**
   * Fetch `url` as a download through the view's own web contents. False when it
   * is not on the view's hub origin: nothing was started.
   */
  download(url: string): boolean
}

export interface AppViewEvents {
  /** A main-frame or sub-frame navigation is about to happen; return false to stop it. */
  readonly onNavigate: (url: string, isMainFrame: boolean) => boolean
  /** A redirect hop (no user gesture): same-origin only, never handed to the system browser; return false to stop it. */
  readonly onRedirect: (url: string) => boolean
  readonly onOpenWindow: (url: string) => void
  /** A main-frame navigation committed with this HTTP status. */
  readonly onResponse: (httpResponseCode: number) => void
  readonly onLoaded: (url: string) => void
  readonly onFailed: (reason: string) => void
}

export interface AppViewHost {
  /** The viewer window's content area, or null when there is no window to attach to. */
  contentSize(): { readonly width: number; readonly height: number } | null
  /** Create a view on the given persisted partition (that hub's own), attached to the viewer window. */
  createView(target: AppViewTarget): AppViewHandle
  openExternal(url: string): void
  notify(viewId: string, state: DesktopAppViewState): void
  log(message: string): void
}

interface LiveView {
  readonly handle: AppViewHandle
  readonly hubOrigin: string
  readonly loadAfterUrl: string | null
  stage: 'handoff' | 'app'
  closed: boolean
  failed: boolean
}

export class AppViewManager {
  private readonly views = new Map<string, LiveView>()
  private readonly preparedOrigins = new Set<string>()
  private counter = 0

  constructor(private readonly host: AppViewHost) {}

  /** `prepareHub` answered ready for this origin: a view may be opened on it. */
  markPrepared(origin: string): void {
    this.preparedOrigins.add(origin)
  }

  get openCount(): number {
    return this.views.size
  }

  private refuse(reason: DesktopAppViewRefusal, detail: string): DesktopOpenAppViewResult {
    this.host.log(`[viewer] app view refused (${reason}): ${detail}`)
    return { status: 'refused', reason }
  }

  open(raw: unknown): DesktopOpenAppViewResult {
    const content = this.host.contentSize()
    if (content === null) return this.refuse('no-window', 'the viewer window is not open')
    const verdict = judgeOpenRequest(raw, this.preparedOrigins, content)
    if (!verdict.ok) return this.refuse(verdict.reason, 'request judged by policy')
    if (this.views.size >= MAX_APP_VIEWS) {
      return this.refuse('view-limit', `${MAX_APP_VIEWS} views already open`)
    }
    const { request } = verdict
    const viewId = `app-view-${(this.counter += 1)}`
    const handle = this.host.createView({
      partition: appViewPartition(request.hubOrigin),
      hubOrigin: request.hubOrigin,
      bounds: request.bounds,
    })
    const live: LiveView = {
      handle,
      hubOrigin: request.hubOrigin,
      loadAfterUrl: request.loadAfterUrl,
      stage: 'handoff',
      closed: false,
      failed: false,
    }
    this.views.set(viewId, live)
    handle.wire({
      onNavigate: (url, isMainFrame) => {
        const decision = classifyAppViewNavigation(url, live.hubOrigin)
        if (decision.action === 'allow') return true
        if (decision.action === 'external' && isMainFrame) this.host.openExternal(decision.url)
        else this.host.log(`[viewer] app view ${viewId} navigation outside the hub origin refused`)
        this.abortedInHandoff(viewId, live)
        return false
      },
      onRedirect: (url) => {
        if (classifyAppViewNavigation(url, live.hubOrigin).action === 'allow') return true
        this.host.log(`[viewer] app view ${viewId} redirect outside the hub origin refused`)
        this.abortedInHandoff(viewId, live)
        return false
      },
      onOpenWindow: (url) => {
        // A framed page opens no window, not even on its own origin (the system
        // browser would show it signed out). What it can mean on its own origin is
        // "give me this file": the view saves that itself, with its session.
        if (handle.download(url)) return
        this.host.log(`[viewer] app view ${viewId} window.open refused`)
      },
      onResponse: (code) => {
        if (live.stage === 'handoff' && (code < 200 || code >= 300)) {
          this.failWith(viewId, `the handoff answered HTTP ${code}`)
        }
      },
      onLoaded: () => {
        if (live.closed || live.failed) return
        if (live.stage === 'handoff' && live.loadAfterUrl !== null) {
          live.stage = 'app'
          handle.load(live.loadAfterUrl).catch((err: unknown) => this.fail(viewId, err))
          return
        }
        live.stage = 'app'
        this.host.notify(viewId, { kind: 'loaded' })
      },
      onFailed: (reason) => this.failWith(viewId, reason),
    })
    handle.load(request.handoffUrl).catch((err: unknown) => {
      // Once the sign-in page finished, the follow-up load is under way and Electron
      // rejects this still-pending promise with ERR_ABORTED (superseded): not a failure.
      if (live.stage === 'handoff') this.fail(viewId, err)
    })
    this.host.log(`[viewer] app view ${viewId} opened for ${request.hubOrigin}`)
    return { status: 'open', viewId }
  }

  setBounds(viewId: unknown, raw: unknown): DesktopAppViewRefusal | null {
    const live = typeof viewId === 'string' ? this.views.get(viewId) : undefined
    if (live === undefined) {
      this.host.log('[viewer] app view bounds refused (unknown-view)')
      return 'unknown-view'
    }
    const content = this.host.contentSize()
    const bounds = parseBounds(raw)
    if (content === null || bounds === null || !boundsInside(bounds, content)) {
      this.host.log('[viewer] app view bounds refused (invalid-bounds)')
      return 'invalid-bounds'
    }
    live.handle.setBounds(bounds)
    return null
  }

  close(viewId: unknown): void {
    if (typeof viewId !== 'string') return
    const live = this.views.get(viewId)
    if (live === undefined) return
    this.views.delete(viewId)
    live.closed = true
    live.handle.destroy()
    this.host.notify(viewId, { kind: 'closed' })
    this.host.log(`[viewer] app view ${viewId} closed`)
  }

  /** The window went away: free every view. */
  closeAll(): void {
    for (const viewId of [...this.views.keys()]) this.close(viewId)
  }

  private abortedInHandoff(viewId: string, live: LiveView): void {
    if (live.stage === 'handoff') this.failWith(viewId, 'the handoff left the hub origin')
  }

  private fail(viewId: string, err: unknown): void {
    this.failWith(viewId, err instanceof Error ? err.message : String(err))
  }

  private failWith(viewId: string, reason: string): void {
    const live = this.views.get(viewId)
    if (live === undefined || live.closed || live.failed) return
    live.failed = true
    this.host.log(`[viewer] app view ${viewId} failed to load: ${reason}`)
    this.host.notify(viewId, { kind: 'failed', reason })
  }
}
