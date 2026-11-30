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
import { classifyAuthWindowOpen, wireAuthNavigation } from './auth-navigation'

export interface AuthSessionDeps {
  readonly partition: string
  readonly parent: BrowserWindow | null
  readonly log: (message: string) => void
}

export function openAuthSessionWindow(
  startUrl: string,
  deps: AuthSessionDeps,
): Promise<DesktopAuthSessionResult> {
  if (!/^https?:\/\//i.test(startUrl)) {
    deps.log('[viewer] auth session refused a non-web start url')
    return Promise.resolve({ status: 'failed', reason: 'the sign-in address is not a web page' })
  }
  return new Promise((resolve) => {
    let settled = false
    const settle = (result: DesktopAuthSessionResult): void => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      modal: deps.parent !== null,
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

    wireAuthNavigation(win.webContents, {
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
