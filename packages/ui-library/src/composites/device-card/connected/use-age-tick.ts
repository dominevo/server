import { useEffect, useState } from 'react'
import { MIN_PLAUSIBLE_TIMESTAMP_MS } from '../../../lib/format-last-seen'

const TICK_MS = 1_000
const YOUNG_MS = 60_000

/** True when the stamp is a real instant and under a minute old: its "since" still changes each second. */
function isYoung(changedAt: number | null | undefined, now: number): boolean {
  if (typeof changedAt !== 'number' || !Number.isFinite(changedAt)) return false
  if (changedAt < MIN_PLAUSIBLE_TIMESTAMP_MS || changedAt > now) return false
  return now - changedAt < YOUNG_MS
}

/**
 * Re-renders the calling card every second while the stamp it shows is younger
 * than a minute ("just now", "12 s"), and never otherwise: the decision is the
 * card's own, from its own stamp, so no timer exists once the text stops
 * changing and one card never keeps another ticking.
 */
export function useAgeTick(changedAt: number | null | undefined): void {
  const [, setTick] = useState(0)
  const young = isYoung(changedAt, Date.now())
  useEffect(() => {
    if (!young) return undefined
    const timer = setTimeout(() => setTick((n) => n + 1), TICK_MS)
    return () => clearTimeout(timer)
  })
}
