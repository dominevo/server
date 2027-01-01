import { useEffect, useRef, type ReactNode } from 'react'
import { fakeHost, type Children } from './fake-host.js'

export const NavigationContainer = ({ children }: Children): ReactNode => children

/** The stack navigation a screen is handed: every call is recorded for the spec. */
export function useNavigation(): Record<string, (...args: unknown[]) => unknown> {
  const record =
    (method: string) =>
    (...args: unknown[]): void => {
      fakeHost.navCalls.push({ method, args })
    }
  return {
    push: record('push'),
    replace: record('replace'),
    goBack: record('goBack'),
    setParams: record('setParams'),
    dispatch: record('dispatch'),
    canGoBack: () => true,
  }
}
export const useIsFocused = (): boolean => fakeHost.focused

/** The library's hold on leaving a screen: a spec asks to leave through `fakeHost.removalGuard`. */
export function usePreventRemove(
  enabled: boolean,
  callback: (event: { data: { action: unknown } }) => void,
): void {
  const latest = useRef(callback)
  latest.current = callback
  useEffect(() => {
    if (!enabled) return undefined
    const guard = (action: unknown): void => latest.current({ data: { action } })
    fakeHost.removalGuard = guard
    return () => {
      if (fakeHost.removalGuard === guard) fakeHost.removalGuard = null
    }
  }, [enabled])
}
