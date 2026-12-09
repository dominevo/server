import type { DesktopAuthSessionResult } from '@dominevo/viewer-bridge'

/**
 * A sign-in session that nobody finishes (the page hangs, the window is left open behind another)
 * still has to answer: the viewer's "Sign in" button waits on this promise. After this long the
 * session resolves `failed` (reason `timeout`) and its window is closed. Five minutes covers a passkey or an SSO
 * round trip with a slow second factor, and no more.
 */
export const AUTH_SESSION_TIMEOUT_MS = 5 * 60_000

export interface AuthSessionSettler {
  /** First call wins; later ones are ignored. Clears the timeout. */
  settle(result: DesktopAuthSessionResult): void
  readonly settled: () => boolean
}

export function createAuthSessionSettler(
  resolve: (result: DesktopAuthSessionResult) => void,
  onTimeout: () => void,
  timeoutMs: number = AUTH_SESSION_TIMEOUT_MS,
): AuthSessionSettler {
  let done = false
  const timer = setTimeout(() => {
    if (done) return
    done = true
    resolve({ status: 'failed', reason: 'timeout' })
    onTimeout()
  }, timeoutMs)
  return {
    settle(result) {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(result)
    },
    settled: () => done,
  }
}
