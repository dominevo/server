/**
 * use-cue-clock — where the picture is between two reports of the player, which come twice a second:
 * too coarse for a line that has to appear with the voice.
 */
import { useEffect, useRef, useState } from 'react'

const TICK_MS = 100
/** Past this without a report the picture stands still, whatever the clock says. */
const CARRY_MS = 750

export function cueClockMs(
  positionMs: number,
  elapsedMs: number,
  running: boolean,
  speed: number,
): number {
  return running ? positionMs + Math.min(CARRY_MS, Math.max(0, elapsedMs)) * speed : positionMs
}

export function useCueClock(positionMs: number, running: boolean, speed: number): number {
  const anchor = useRef({ positionMs, at: Date.now() })
  if (anchor.current.positionMs !== positionMs) anchor.current = { positionMs, at: Date.now() }
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!running) return
    anchor.current = { ...anchor.current, at: Date.now() }
    const timer = setInterval(() => setTick((n) => n + 1), TICK_MS)
    return () => clearInterval(timer)
  }, [running])
  return cueClockMs(positionMs, Date.now() - anchor.current.at, running, speed)
}
