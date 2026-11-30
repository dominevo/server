/**
 * What a sign-in window may navigate to — pure, no Electron.
 *
 * A hub sign-in (password, SSO, passkey) ends by sending the browser to the
 * app callback (`dominevo://auth-callback?code=…`, the allowlist in
 * `@dominevo/types`). The shell has no OS protocol handler for it: the auth
 * window catches that navigation itself, before the OS would see it, and hands
 * the URL to the viewer. Everything else that is not a web page is stopped, so
 * a hub page can neither open another app through a custom scheme nor reach
 * the viewer's own scheme.
 */
import { parseAppAuthCallback } from '@dominevo/app-auth-callback'

export type AuthNavigation =
  | { readonly kind: 'callback'; readonly callbackUrl: string }
  | { readonly kind: 'allow' }
  | { readonly kind: 'block' }

/** The URL up to (not including) its query or fragment. */
function withoutRiders(url: string): string {
  const cut = url.search(/[?#]/)
  return cut < 0 ? url : url.slice(0, cut)
}

/** The `state` query value of a URL, or null. */
export function stateOf(url: string): string | null {
  try {
    return new URL(url).searchParams.get('state')
  } catch {
    return null
  }
}

/**
 * `expectedState` is the `state` of the start URL this window was opened for:
 * the hub echoes it into the callback, so a callback whose `state` differs (or
 * is missing) belongs to some other flow and is stopped, not delivered. A
 * callback reached in a subframe is never delivered either.
 */
export function classifyAuthNavigation(
  url: string,
  expectedState: string,
  isMainFrame = true,
): AuthNavigation {
  if (parseAppAuthCallback(withoutRiders(url)) !== null) {
    return isMainFrame && stateOf(url) === expectedState
      ? { kind: 'callback', callbackUrl: url }
      : { kind: 'block' }
  }
  return /^https?:\/\//i.test(url) ? { kind: 'allow' } : { kind: 'block' }
}

export type AuthWindowOpen =
  | { readonly action: 'external'; readonly url: string }
  | { readonly action: 'deny' }

/** `window.open` from a sign-in page: web links go to the system browser; nothing else is opened, `dominevo:` included. */
export function classifyAuthWindowOpen(url: string): AuthWindowOpen {
  return /^https?:\/\//i.test(url) ? { action: 'external', url } : { action: 'deny' }
}

/** The slice of an Electron navigation event the wiring reads. */
export interface AuthNavigationEvent {
  readonly url: string
  /** Absent only in fakes that do not care; Electron always sets it. */
  readonly isMainFrame?: boolean
  preventDefault(): void
}

/** The slice of `webContents` the wiring needs; a fake implements it in specs. */
export interface AuthNavigationTarget {
  on(eventName: string, listener: (event: AuthNavigationEvent) => void): void
}

export interface AuthNavigationHandlers {
  readonly onCallback: (callbackUrl: string) => void
  readonly onBlocked: (url: string) => void
}

/** The three events a navigation can arrive through, redirects and subframes included. */
export const AUTH_NAVIGATION_EVENTS = [
  'will-redirect',
  'will-navigate',
  'will-frame-navigate',
] as const

export function wireAuthNavigation(
  target: AuthNavigationTarget,
  expectedState: string,
  handlers: AuthNavigationHandlers,
): void {
  for (const eventName of AUTH_NAVIGATION_EVENTS) {
    target.on(eventName, (event) => {
      const verdict = classifyAuthNavigation(event.url, expectedState, event.isMainFrame ?? true)
      if (verdict.kind === 'allow') return
      event.preventDefault()
      if (verdict.kind === 'callback') handlers.onCallback(verdict.callbackUrl)
      else handlers.onBlocked(event.url)
    })
  }
}
