/**
 * Where the bundled viewer's window may go: nowhere but the bundle.
 *
 * A page reaches another document of the bundle by any of three navigation
 * events; anything else is stopped. A web link in the main frame, and a
 * `window.open` of one, go to the system browser, never into a window that
 * carries the bridge. Nothing here fetches anything: a hub file the page wants
 * saved is asked for through the bridge (`hub-file-download.ts`).
 *
 * No Electron import: the web contents are the narrow shape below.
 */
import { isViewerPageUrl } from './viewer-protocol'

export type ViewerLeave =
  /** A document of the bundle: the navigation goes on. */
  | { readonly action: 'stay' }
  /** A web link for the system browser. */
  | { readonly action: 'external'; readonly url: string }
  | { readonly action: 'refuse' }

const WEB_URL = /^https?:\/\//i

/** Judge one navigation of the window. Only the main frame may send a link out. */
export function classifyViewerNavigation(url: string, isMainFrame: boolean): ViewerLeave {
  if (isViewerPageUrl(url)) return { action: 'stay' }
  return WEB_URL.test(url) && isMainFrame ? { action: 'external', url } : { action: 'refuse' }
}

/** Judge one `window.open`: it never opens a window; a web link goes out. */
export function classifyViewerWindowOpen(url: string): ViewerLeave {
  return WEB_URL.test(url) ? { action: 'external', url } : { action: 'refuse' }
}

export interface ViewerNavigationEvent {
  readonly url: string
  readonly isMainFrame: boolean
  preventDefault(): void
}

export interface ViewerWindowOpenDetails {
  readonly url: string
}

export interface ViewerWindowOpenAnswer {
  readonly action: 'deny'
}

export type ViewerNavigationListener = (event: ViewerNavigationEvent) => void

/** The part of the window's web contents used here. */
export interface ViewerNavigationContents {
  on(event: string, listener: ViewerNavigationListener): unknown
  setWindowOpenHandler(handler: (details: ViewerWindowOpenDetails) => ViewerWindowOpenAnswer): void
}

export interface ViewerNavigationDeps {
  readonly openExternal: (url: string) => void
  readonly log: (message: string) => void
}

const NAVIGATION_EVENTS = ['will-navigate', 'will-redirect', 'will-frame-navigate'] as const

export function wireViewerNavigation(
  contents: ViewerNavigationContents,
  deps: ViewerNavigationDeps,
): void {
  for (const eventName of NAVIGATION_EVENTS) {
    contents.on(eventName, (event) => {
      const leave = classifyViewerNavigation(event.url, event.isMainFrame)
      if (leave.action === 'stay') return
      event.preventDefault()
      if (leave.action === 'external') deps.openExternal(leave.url)
      else deps.log(`[viewer] ${eventName} away from the bundle refused`)
    })
  }
  contents.setWindowOpenHandler(({ url }) => {
    const leave = classifyViewerWindowOpen(url)
    if (leave.action === 'external') deps.openExternal(leave.url)
    else deps.log('[viewer] window.open of a non-web address refused')
    return { action: 'deny' }
  })
}
