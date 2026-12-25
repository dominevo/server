/** use-stable — a function that never changes and always runs its latest version, for pieces drawn only when they change. */
import { useCallback, useLayoutEffect, useRef } from 'react'

export function useStable<A extends readonly unknown[]>(
  run: (...args: A) => void,
): (...args: A) => void {
  const latest = useRef(run)
  useLayoutEffect(() => {
    latest.current = run
  }, [run])
  return useCallback((...args: A) => latest.current(...args), [])
}
