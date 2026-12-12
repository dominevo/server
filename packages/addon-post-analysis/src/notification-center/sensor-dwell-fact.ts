/**
 * The fact a dwell subject freezes (planning#1145) — ONE builder for the live
 * dwell watch and for the rule tester, so a tested notice carries exactly the
 * fields (and therefore the words and template variables) of a real one.
 */
import type { NcSensorDwellFact, NcSensorDwellPhase } from './rule-engine.js'

export interface DwellFactInput {
  readonly phase: NcSensorDwellPhase
  readonly state: NcSensorDwellFact['state']
  readonly n: number
  readonly sinceMs: number
  /** The epoch ms the notice was decided at. */
  readonly now: number
}

export function buildDwellFact(input: DwellFactInput): NcSensorDwellFact {
  return {
    phase: input.phase,
    state: input.state,
    n: input.n,
    sinceMs: input.sinceMs,
    heldMs: Math.max(0, input.now - input.sinceMs),
  }
}
