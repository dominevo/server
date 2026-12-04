import { useCallback, useRef } from 'react'

/**
 * A callback with a stable identity that always runs the latest closure. The shell compares a header's
 * `actions` by identity, so an action's `onPress` must not change every render.
 */
export function useLatest<TArgs extends readonly unknown[]>(
  fn: (...args: TArgs) => void,
): (...args: TArgs) => void {
  const ref = useRef(fn)
  ref.current = fn
  return useCallback((...args: TArgs) => ref.current(...args), [])
}
