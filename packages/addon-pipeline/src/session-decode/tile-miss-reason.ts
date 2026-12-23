/**
 * The words for a tile-fallback miss: which rung could not answer, and how the
 * hold let the frame go. Named per RUNG because they have different fixes:
 * "subject tiles are off", "the scene rung is off" and "the rectangle is outside
 * every container" are three sentences, and one "not retained" hid all of them.
 */
import type { PendingCutWait } from './pending-cuts.js'
import type { LeaseEndReason } from './native-lease-store.js'

export interface TileMissFacts {
  readonly frameId: number
  readonly wait: PendingCutWait
  readonly cutWaitMs: number
  /** How the hold let this frame go (planning#1437); `null` = not held, or the exit is forgotten. */
  readonly holdExit: LeaseEndReason | null
  readonly subjectTilesEnabled: boolean
  readonly sceneTilesEnabled: boolean
  /** Anything retained (subject or scene tile) for this frame at all. */
  readonly anyTileRetained: boolean
}

export function describeTileMiss(facts: TileMissFacts): string {
  const gone = `frame ${facts.frameId} released (hold exit: ${facts.holdExit ?? 'not held or forgotten'})`
  // A branch that DROPS work names itself: this one gave up on a cut still
  // running — the pixels existed and the request outran the encode.
  if (facts.wait === 'timeout') {
    return (
      `${gone} and its tile cut did not finish within ` +
      `${facts.cutWaitMs} ms — the request outran the encode, not the retention`
    )
  }
  if (!facts.subjectTilesEnabled && !facts.sceneTilesEnabled) {
    return `${gone} and retention is DISABLED (tileBudgetMb 0, sceneBudgetMb 0)`
  }
  if (!facts.sceneTilesEnabled) {
    return (
      `${gone} and no retained subject tile contains the requested ` +
      `rectangle; scene tiles are DISABLED (sceneBudgetMb 0), so a full-frame request ` +
      `cannot be served at all`
    )
  }
  if (!facts.subjectTilesEnabled) {
    return `${gone} and subject tiles are DISABLED (tileBudgetMb 0)`
  }
  // "Was anything retained for this frame at all" separates an evicted/never-cut
  // frame from a rectangle no retained tile happens to contain.
  if (!facts.anyTileRetained) return `${gone} and no retained tile for this frame`
  return `${gone} and no retained subject or scene tile contains the requested rectangle`
}
