/**
 * The brightness somebody just asked of several lights. They answer one after the other and the mean
 * moves with each answer: until the last one the bar shows what was asked.
 */
import { useCallback, useEffect, useState } from 'react'

/** Longer than a command may take (`sendNow`): an answer that never comes does not hold the bar. */
const MOST_MS = 12_000
/** A light that is still changing is read again a moment after its answer (`settle` of the page). */
const SETTLED_MS = 3_000
/** The tiles the lights answered with reach the page a moment after the last answer. */
const DRAWN_MS = 100

/** How the lights answered: all of them did it, or at least one did not. */
export type LevelOutcome = 'all' | 'some'

interface Held {
  readonly value: number
  readonly outcome: LevelOutcome | null
}

export interface HeldLevel {
  readonly value: number | null
  readonly hold: (value: number, answered: Promise<LevelOutcome>) => void
}

const waitOf = ({ outcome }: Held): number =>
  outcome === null ? MOST_MS : outcome === 'all' ? SETTLED_MS : DRAWN_MS

export function useHeldLevel(served: number | null): HeldLevel {
  const [held, setHeld] = useState<Held | null>(null)
  const hold = useCallback((value: number, answered: Promise<LevelOutcome>) => {
    const asked: Held = { value, outcome: null }
    setHeld(asked)
    // Moved again meanwhile: that value has its own answers.
    void answered.then((outcome) =>
      setHeld((now) => (now === asked ? { ...asked, outcome } : now)),
    )
  }, [])
  const isThere = held !== null && held.outcome !== null && served === held.value
  useEffect(() => {
    if (held === null) return undefined
    const timer = setTimeout(() => setHeld(null), isThere ? 0 : waitOf(held))
    return () => clearTimeout(timer)
  }, [held, isThere])
  return { value: held === null ? served : held.value, hold }
}
