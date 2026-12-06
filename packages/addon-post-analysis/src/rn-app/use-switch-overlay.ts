import { useCallback, useEffect, useState } from 'react'
import { settleOverlay, type SwitchOverlay } from './optimistic-switch.js'

/** The overlay of `optimistic-switch`, settled whenever the server's values change. */
export function useSwitchOverlay(server: Readonly<Record<string, boolean>>): {
  readonly overlay: SwitchOverlay
  readonly update: (change: (held: SwitchOverlay) => SwitchOverlay) => void
} {
  const [overlay, setOverlay] = useState<SwitchOverlay>({})
  useEffect(() => {
    setOverlay((held) => settleOverlay(held, server))
  }, [server])
  const update = useCallback(
    (change: (held: SwitchOverlay) => SwitchOverlay): void => setOverlay(change),
    [],
  )
  return { overlay, update }
}
