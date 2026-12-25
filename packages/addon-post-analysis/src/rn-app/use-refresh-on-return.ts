/**
 * use-refresh-on-return — a screen the person comes back to after a while asks the hub again (planning#1600). A short
 * look elsewhere changes nothing: the list keeps its place. What is under a page, a menu or a selection is left alone.
 */
import { useEffect, useRef } from 'react'

/** Shorter than this the person is still in the same visit. */
export const RETURN_AFTER_MS = 60_000

export function useRefreshOnReturn(active: boolean, busy: boolean, refresh: () => void): void {
  const latest = useRef({ busy, refresh })
  latest.current = { busy, refresh }
  const leftAt = useRef<number | null>(null)
  useEffect(() => {
    if (!active) {
      leftAt.current = Date.now()
      return
    }
    const away = leftAt.current === null ? 0 : Date.now() - leftAt.current
    leftAt.current = null
    if (away >= RETURN_AFTER_MS && !latest.current.busy) latest.current.refresh()
  }, [active])
}
