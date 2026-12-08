import { useEffect, useState } from 'react'
import { readYoungValue, resetYoungRead } from './coarse-duration'

const TICK_MS = 1_000

/**
 * Re-renders the card every second while it shows a value younger than a
 * minute ("just now", "12 s"), and not at all otherwise: the timer exists only
 * for as long as the rendered value can still change. Call it BEFORE the
 * card's `sinceText` / `coarseDuration` reads in the same render.
 */
export function useAgeTick(): void {
  const [, setTick] = useState(0)
  resetYoungRead()
  // Runs after every render, once the reads above have set the hint.
  useEffect(() => {
    if (!readYoungValue()) return undefined
    const timer = setTimeout(() => setTick((n) => n + 1), TICK_MS)
    return () => clearTimeout(timer)
  })
}
