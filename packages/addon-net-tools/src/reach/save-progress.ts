import type { NetReachRefusal, NetReachSaveResult } from '@dominevo/types'

type Placing = 'replace' | 'create'

/**
 * How far a save got. When the answer of the machine is lost, this says what may be true there: nothing was
 * touched, the file may have been, or the save was already done.
 */
export interface SaveProgress {
  /** Before a temporary copy is opened, so that even one nobody heard about is named. */
  staging(part: string): void
  /** Our temporary copy is gone. */
  cleared(): void
  /** From here until `placed` the target itself may change: replaced, or made new (a copy too). */
  placing(how: Placing): void
  placed(result: NetReachSaveResult): void
  /** The machine said no, with the target as it was. */
  refused(): void
  /** The answer when the rest was lost. */
  lost(why: string): NetReachSaveResult
}

export function createSaveProgress(): SaveProgress {
  let part: string | null = null
  let placing: Placing | null = null
  let done: NetReachSaveResult | null = null
  return {
    staging: (path) => {
      part = path
    },
    cleared: () => {
      part = null
    },
    placing: (how) => {
      placing = how
    },
    refused: () => {
      placing = null
    },
    placed: (result) => {
      done = result
    },
    lost: (why) => {
      if (done !== null) return done
      if (placing !== null)
        return outcomeUnknown(
          `${why} while the new text was taking its place; ${
            placing === 'replace'
              ? `the whole new text may be at ${part}, and the old one at a name ending in .bak-<id> beside the file`
              : `it is whole, under its new name or at ${part}`
          }`,
        )
      return {
        kind: 'refused',
        reason: 'unreachable',
        detail: `${why}; the file was not changed${part === null ? '' : `, a temporary copy may be left at ${part}`}`,
      }
    },
  }
}

export const outcomeUnknown = (detail: string): NetReachSaveResult => ({
  kind: 'refused',
  reason: 'outcome-unknown',
  detail,
})

/** The same refusal, with the temporary copy that could not be removed. */
export const alsoLeft = (refusal: NetReachRefusal, left: string | null): NetReachRefusal =>
  left === null || refusal.reason === 'host-key-changed'
    ? refusal
    : { ...refusal, detail: `${refusal.detail}; a temporary copy is left at ${left}` }
