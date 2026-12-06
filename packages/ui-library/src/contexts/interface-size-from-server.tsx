/**
 * Reads the user's interface size ONCE, at the top, and applies it to the
 * document root as `--interface-scale`. While the read is pending or failed the
 * default (1) applies — the page never waits for the preference.
 */
import { useEffect, type ReactElement, type ReactNode } from 'react'
import { useAccountInterfaceSize } from '../hooks/use-account-interface-size'
import { INTERFACE_SCALE, INTERFACE_SCALE_PROPERTY } from '../lib/interface-size'

export function InterfaceSizeFromServer({
  children,
}: {
  readonly children: ReactNode
}): ReactElement {
  const { value } = useAccountInterfaceSize()
  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty(INTERFACE_SCALE_PROPERTY, String(INTERFACE_SCALE[value]))
    return () => {
      root.style.removeProperty(INTERFACE_SCALE_PROPERTY)
    }
  }, [value])
  return <>{children}</>
}
