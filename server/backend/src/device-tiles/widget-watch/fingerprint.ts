/**
 * What a phone's widgets SHOW, reduced to the discrete facts that justify reloading them.
 *
 * A reload push spends a budget the system does not publish, so it is reserved for a change a
 * person would notice at a glance: a light switched, a door opened, a lock turned, a mode set, a
 * device lost, a different action offered. A reading that drifts (temperature, power, battery)
 * is never a fact here: the widgets' own timeline already refreshes those, and a push per
 * reading would spend the whole budget in minutes.
 *
 * Only structured fields are read. A rendered text (`stateText`, `value`) may carry a number
 * formatted for the phone's language and is never parsed.
 */
import type { DeviceTile, ReadValueResult } from '@dominevo/types'

/** What a re-read could not answer. It is not a change: the phone keeps what it shows. */
export const READ_FAILED = Symbol('widget-read-failed')
export type Fingerprint = string | typeof READ_FAILED

/** The discrete facts of one tile; `null` (not visible, gone) is a fact of its own. */
export function tileFingerprint(tile: DeviceTile | null): string {
  if (tile === null) return 'absent'
  const modes = tile.secondary.flatMap((s) => (s.type === 'modes' ? [s.current ?? null] : []))
  return JSON.stringify([
    tile.ref.kind === 'device' ? tile.ref.deviceId : tile.ref.actionId,
    tile.state,
    tile.primary?.id ?? null,
    tile.primaryGated,
    modes,
    // Only that something runs: the end clock and the progress are numbers that move.
    tile.activity !== undefined,
  ])
}

/** A text with a digit may be a reading in words ("21.5 C"): it is not a discrete fact. */
const HAS_DIGIT = /\d/

/**
 * The discrete fact of one value read. A number (or any measured quantity) contributes only that
 * a reading exists, never its magnitude; a word or a flag contributes itself. `READ_FAILED` when
 * the read itself failed (D393: an unread value is not a changed value).
 */
export function valueFingerprint(result: ReadValueResult): Fingerprint {
  if (result.reason === 'read-failed') return READ_FAILED
  const { value } = result
  if (value === null) return `none:${result.reason ?? 'no-value'}`
  if (typeof value === 'number' || result.quantity !== null) return 'reading'
  if (typeof value === 'boolean') return `flag:${value}`
  return HAS_DIGIT.test(value) ? 'reading' : `word:${value}`
}
