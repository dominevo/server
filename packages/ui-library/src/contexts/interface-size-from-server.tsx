/**
 * Applies the user's interface size to the document root as `--interface-scale`.
 * Until the account preference answers, the per-viewer mirror (localStorage,
 * also applied by the inline script in index.html before first paint) holds, so
 * a Compact / Large user does not reflow on load; with no mirror the default
 * (1) applies. The page never waits for the preference. Once the server
 * answers, its value wins and refreshes the mirror. A failed read changes
 * nothing.
 */
import { useEffect, type ReactElement, type ReactNode } from 'react'
import { useAccountInterfaceSize } from '../hooks/use-account-interface-size'
import {
  DEFAULT_INTERFACE_SIZE,
  INTERFACE_SCALE,
  INTERFACE_SCALE_PROPERTY,
  readStoredInterfaceSize,
  storeInterfaceSize,
} from '../lib/interface-size'

export function InterfaceSizeFromServer({
  children,
}: {
  readonly children: ReactNode
}): ReactElement {
  const { status, value } = useAccountInterfaceSize()
  useEffect(() => {
    const root = document.documentElement
    const size = status === 'ok' ? value : (readStoredInterfaceSize() ?? DEFAULT_INTERFACE_SIZE)
    if (status === 'ok') storeInterfaceSize(value)
    root.style.setProperty(INTERFACE_SCALE_PROPERTY, String(INTERFACE_SCALE[size]))
    return () => {
      root.style.removeProperty(INTERFACE_SCALE_PROPERTY)
    }
  }, [status, value])
  return <>{children}</>
}
