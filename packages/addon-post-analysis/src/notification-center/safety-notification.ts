/**
 * Does a row tell of a danger (planning#1636)? Smoke, water, gas, an alarming sound or a critical
 * alert is never made quiet for another notification. An alarm says so by its category.
 *
 * Judged from the row alone, whatever priority its rule has: a leak sensor on an everyday rule is
 * still a leak.
 */
import { isSafetyEventKind } from '@dominevo/types'
import type { NcOutboxEntry } from './outbox.js'

export function isSafetyRow(entry: Pick<NcOutboxEntry, 'payload'>): boolean {
  const { className, audio, systemEvent } = entry.payload.subject
  if (systemEvent !== undefined) {
    return systemEvent.safety === true || systemEvent.kind === 'alert-critical'
  }
  return isSafetyEventKind(className) || (audio?.labels ?? []).some(isSafetyEventKind)
}
