import type { DeviceConfirmRequest } from '@dominevo/ui-library'
import type { TileConfirm } from '@dominevo/types'
import { useCallback, useEffect, useRef, useState } from 'react'

/** How long a request waits for the card to draw the control that answers it. */
export const EMBED_CONFIRM_HOLD_MS = 10_000

/** The same message a moment apart, from `window` and `document`, counts once. */
export const EMBED_CONFIRM_DEDUPE_MS = 1_000

interface HeldRequest extends DeviceConfirmRequest {
  readonly deviceId: number
}

export interface HeldConfirmRequest {
  /** What the card is offered: nothing until the session is known to be allowed to command. */
  readonly request: DeviceConfirmRequest | null
  /** Hold the word of one `open-confirm` message (a later message replaces it). */
  readonly hold: (word: TileConfirm, forDeviceId: number) => void
}

/**
 * One `open-confirm` message, held until the card has drawn the control it names. The message
 * may arrive before the device state or the grant has loaded; it is offered to the card only
 * once `canActuate` is true (`null` = not answered yet, `false` drops it), numbered so the
 * card serves it once, and let go after {@link EMBED_CONFIRM_HOLD_MS} or when another device
 * is shown. It never runs anything: the card arms its own prompt and the user confirms there.
 */
export function useHeldConfirmRequest(
  canActuate: boolean | null,
  deviceId: number | null,
): HeldConfirmRequest {
  const [held, setHeld] = useState<HeldRequest | null>(null)
  const seq = useRef(0)
  const last = useRef<{ word: TileConfirm; deviceId: number; at: number } | null>(null)
  const hold = useCallback((word: TileConfirm, forDeviceId: number): void => {
    // The app sends one message on `window` and on `document`: the same word for the same
    // device a moment apart is that one message, not a second ask.
    const now = Date.now()
    const before = last.current
    last.current = { word, deviceId: forDeviceId, at: now }
    if (
      before !== null &&
      before.word === word &&
      before.deviceId === forDeviceId &&
      now - before.at < EMBED_CONFIRM_DEDUPE_MS
    )
      return
    seq.current += 1
    setHeld({ id: seq.current, word, deviceId: forDeviceId })
  }, [])
  useEffect(() => {
    setHeld(null)
  }, [deviceId])
  useEffect(() => {
    if (canActuate === false) setHeld(null)
  }, [canActuate])
  useEffect(() => {
    if (held === null) return undefined
    const timer = setTimeout(() => setHeld(null), EMBED_CONFIRM_HOLD_MS)
    return () => clearTimeout(timer)
  }, [held])
  // A request belongs to the device it was sent for: the first render of another device never takes it.
  const request =
    canActuate === true && held !== null && held.deviceId === deviceId
      ? { id: held.id, word: held.word }
      : null
  return { request, hold }
}
