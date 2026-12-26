/** use-passed — draws again when a limit has passed: the words would go on saying that it has not. */
import { useEffect, useState } from 'react'
import type { ReachedLimit } from './chat-limit.js'

export function usePassed(limit: ReachedLimit | null): void {
  const [, setPassed] = useState(false)
  const at = limit === null || limit.kind === 'unknown' ? null : limit.passesAt
  useEffect(() => {
    if (at === null) return undefined
    const timer = setTimeout(() => setPassed(true), Math.max(0, at - Date.now()))
    return () => {
      clearTimeout(timer)
      setPassed(false)
    }
  }, [at])
}
