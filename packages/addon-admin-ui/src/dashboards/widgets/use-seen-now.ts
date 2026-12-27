import { useEffect, useState } from 'react'

const MINUTE_MS = 60_000

/** The time, told again this often while the page is looked at, and when it is looked at again. */
export function useSeenNow(everyMs: number = MINUTE_MS): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tell = (): void => {
      if (document.visibilityState !== 'hidden') setNow(Date.now())
    }
    const timer = setInterval(tell, everyMs)
    document.addEventListener('visibilitychange', tell)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tell)
    }
  }, [everyMs])
  return now
}
