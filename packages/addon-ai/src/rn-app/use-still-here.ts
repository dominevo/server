/** use-still-here — whether a piece is still on the screen, for what comes back after it was closed. */
import { useCallback, useEffect, useRef } from 'react'

export function useStillHere(): () => boolean {
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  return useCallback(() => here.current, [])
}
