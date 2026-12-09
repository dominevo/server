/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- Electron types not resolved by eslint */
/**
 * The sign-in window: a hub's login page (password, SSO, passkey) in a shell
 * BrowserWindow on the viewer's own session, so the cookies it sets are the
 * ones the bundled viewer then uses.
 *
 * It ends in exactly one of three ways, all reported to the caller as a
 * `DesktopAuthSessionResult`: the page navigated to the app callback
 * (`completed`, URL included), the operator closed the window (`cancelled`),
 * or the start page could not load (`failed`). The navigation policy is the
 * pure `auth-navigation.ts`; nothing here opens a `dominevo:` URL, and no
 * preload is attached — the hub's page never sees the bridge.
 */
import type { DesktopAuthSessionResult } from '@dominevo/viewer-bridge'
import { BrowserWindow, shell } from 'electron'
import { createAuthSessionSettler } from './auth-session-settle'
import { classifyAuthWindowOpen, stateOf, wireAuthNavigation } from './auth-navigation'

export interface AuthSessionDeps {
  readonly partition: string
  readonly parent: BrowserWindow | null
  readonly log: (message: string) => void
}

/** The one sign-in in flight, so the viewer can cancel it. */
let pending: { readonly win: BrowserWindow } | null = null

/** Close the pending sign-in window, if any; its session settles `cancelled`. Idempotent. */
export function cancelAuthSession(): void {
  const current = pending
  if (current !== null && !current.win.isDestroyed()) current.win.close()
}

export function openAuthSessionWindow(
  startUrl: string,
  deps: AuthSessionDeps,
): Promise<DesktopAuthSessionResult> {
  if (!/^https?:\/\//i.test(startUrl)) {
    deps.log('[viewer] auth session refused a non-web start url')
    return Promise.resolve({ status: 'failed', reason: 'the sign-in address is not a web page' })
  }
  // The hub echoes the start URL's `state` into the callback; the window accepts
  // only a callback carrying it, so another flow's callback is never delivered.
  const expectedState = stateOf(startUrl)
  if (expectedState === null || expectedState === '') {
    deps.log('[viewer] auth session refused a start url with no state')
    return Promise.resolve({ status: 'failed', reason: 'the sign-in address carries no state' })
  }
  return new Promise((resolve) => {
    // Always settles: closed, completed, failed, or `failed`/`timeout` after AUTH_SESSION_TIMEOUT_MS.
    const settler = createAuthSessionSettler(resolve, () => {
      deps.log('[viewer] auth session timed out; closing the sign-in window')
      if (!win.isDestroyed()) win.close()
    })
    const settle = settler.settle
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      // macOS draws a modal child as a sheet with no title bar and no close button; a sign-in
      // that hangs could then never be dismissed. There it is a normal, closable child window.
      modal: deps.parent !== null && process.platform !== 'darwin',
      ...(deps.parent === null ? {} : { parent: deps.parent }),
      title: 'Sign in',
      backgroundColor: '#0c0a09',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: deps.partition,
      },
    })
    win.setMenuBarVisibility(false)
    pending = { win }

    wireAuthNavigation(win.webContents, expectedState, {
      onCallback: (callbackUrl) => {
        deps.log('[viewer] auth session completed at the app callback')
        settle({ status: 'completed', callbackUrl })
        win.close()
      },
      onBlocked: (url) => {
        deps.log(`[viewer] auth session blocked a navigation to ${url.split(':')[0] ?? 'unknown'}:`)
      },
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      const decision = classifyAuthWindowOpen(url)
      if (decision.action === 'external') void shell.openExternal(decision.url)
      else deps.log('[viewer] auth session refused a window.open')
      return { action: 'deny' }
    })
    win.on('closed', () => {
      deps.log('[viewer] auth session window closed')
      if (pending?.win === win) pending = null
      settle({ status: 'cancelled' })
    })
    win.loadURL(startUrl).catch((err: unknown) => {
      const reason = err instanceof Error ? err.message : String(err)
      deps.log(`[viewer] auth session load ended: ${reason}`)
      // A navigation the policy stopped (the callback) also rejects the load; the
      // callback already settled, so this only reports a page that never loaded.
      settle({ status: 'failed', reason })
      if (!win.isDestroyed()) win.close()
    })
  })
}
