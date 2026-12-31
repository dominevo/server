/**
 * Which blocks of an apply do not wait for the composer's own rows.
 *
 * Declaring the own rows takes one device after the other, and is slow on a
 * loaded hub. A block on an EXISTING device (a camera's doorbell fed by a
 * switch) needs no own row, so it gets its runtime, sources and claims first.
 */
import { COMPOSER_ADDON_ID } from '@dominevo/types'
import type { ClaimKey } from './claim-gate.js'
import type { PlannedBlock } from './composer-plan.js'
import type { LiveComposition } from './composer-verdict.js'

export interface ApplyPhases {
  /** Brought up before the own rows are declared. */
  readonly early: readonly PlannedBlock[]
  /** Brought up after the declaration. */
  readonly deferred: readonly PlannedBlock[]
  /** Live entries the first phase keeps as they are. */
  readonly keptByEarly: ReadonlySet<string>
}

function needsNoOwnRow(p: PlannedBlock, previous: LiveComposition | undefined): boolean {
  if (p.target.kind !== 'existing' || p.target.ref.addonId === COMPOSER_ADDON_ID) return false
  // A block that changes the kind of its target also changes a composed device.
  if (previous !== undefined && previous.planned.target.kind !== 'existing') return false
  // A source the composer declares may not be there before the declaration: the
  // tracker would take it for a removed device.
  return p.fields.every((field) =>
    field.reads.every((read) => read.source.addonId !== COMPOSER_ADDON_ID),
  )
}

/**
 * Null when the apply runs in one go: no block can go first, or a claim to
 * release belongs to a block that goes later. Such a claim must be released
 * after its old runtime stopped and before any other block claims it.
 */
export function applyPhases(
  planned: readonly PlannedBlock[],
  live: ReadonlyMap<string, LiveComposition>,
  releasing: readonly ClaimKey[],
): ApplyPhases | null {
  const early = planned.filter((p) => needsNoOwnRow(p, live.get(p.block.id)))
  if (early.length === 0) return null
  const earlyIds = new Set(early.map((p) => p.block.id))
  const deferred = planned.filter((p) => !earlyIds.has(p.block.id))
  const deferredIds = new Set(deferred.map((p) => p.block.id))
  if (releasing.some((key) => deferredIds.has(key.owner))) return null
  // A vanished block of a composed device is stopped after the declaration, as ever.
  const vanishedOwn = [...live]
    .filter(([id, entry]) => !earlyIds.has(id) && entry.planned.target.kind !== 'existing')
    .map(([id]) => id)
  return { early, deferred, keptByEarly: new Set([...deferredIds, ...vanishedOwn]) }
}
