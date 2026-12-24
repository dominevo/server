import type { ReactNode } from 'react'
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
    canGoBack: () => true,
  }
}
export const useIsFocused = (): boolean => fakeHost.focused
