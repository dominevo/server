/**
 * Asks again for the code of an addon's widget that did not load: nobody may be there to press "Try
 * again". Rarely, because the browser keeps for ever the files each try brings.
 */
import { useEffect, useRef } from 'react'
import { usePageTilesContext } from '../data/page-tiles'

const FIRST_WAIT_MS = 60_000
const LONGEST_WAIT_MS = 30 * 60_000
/** When the page, the network or the hub is back it does not wait its turn, only this long. */
const SHORTEST_WAIT_MS = 30_000

interface Waiter {
  readonly retry: () => void
  readonly connected: () => boolean
}

/** The widgets whose code comes from one remote are asked for together: it is one load. */
interface FailedRemote {
  readonly waiters: Set<Waiter>
  /** Tries made by themselves. It stays when the widgets leave: coming back is no reason to hurry. */
  tries: number
  failedAt: number
  timer: ReturnType<typeof setTimeout> | undefined
}

const failedRemotes = new Map<string, FailedRemote>()

function tryAgain(remote: FailedRemote): void {
  // Not now: what brings the page or the hub back asks again.
  if (document.visibilityState !== 'visible') return
  const waiters = [...remote.waiters]
  if (!waiters.some(({ connected }) => connected())) return
  remote.tries += 1
  for (const { retry } of waiters) retry()
}

function wait(remote: FailedRemote, ms: number): void {
  clearTimeout(remote.timer)
  const left = Math.max(0, remote.failedAt + ms - Date.now())
  remote.timer = setTimeout(() => tryAgain(remote), left)
}

function join(remoteName: string, waiter: Waiter): () => void {
  const remote: FailedRemote = failedRemotes.get(remoteName) ?? {
    waiters: new Set(),
    tries: 0,
    failedAt: 0,
    timer: undefined,
  }
  failedRemotes.set(remoteName, remote)
  if (remote.waiters.size === 0) {
    remote.failedAt = Date.now()
    wait(remote, Math.min(FIRST_WAIT_MS * 2 ** remote.tries, LONGEST_WAIT_MS))
  }
  remote.waiters.add(waiter)
  return () => {
    remote.waiters.delete(waiter)
    if (remote.waiters.size === 0) clearTimeout(remote.timer)
  }
}

function hurry(remoteName: string): void {
  const remote = failedRemotes.get(remoteName)
  if (remote && remote.waiters.size > 0) wait(remote, SHORTEST_WAIT_MS)
}

/** For what is drawn while the code of `remoteName` is missing; `retry` loads it again. */
export function useBundleRetry(remoteName: string, retry: () => void): void {
  const { connected } = usePageTilesContext()
  const latest = useRef({ retry, connected })
  latest.current = { retry, connected }
  useEffect(
    () =>
      join(remoteName, {
        retry: () => latest.current.retry(),
        connected: () => latest.current.connected,
      }),
    [remoteName],
  )
  const wasConnected = useRef(connected)
  useEffect(() => {
    if (connected && !wasConnected.current) hurry(remoteName)
    wasConnected.current = connected
  }, [connected, remoteName])
  useEffect(() => {
    const back = (): void => {
      if (document.visibilityState === 'visible') hurry(remoteName)
    }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('online', back)
    return () => {
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('online', back)
    }
  }, [remoteName])
}
