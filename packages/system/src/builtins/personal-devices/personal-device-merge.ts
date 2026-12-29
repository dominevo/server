/**
 * Two records of one phone become one (planning#1301). A phone that registered twice in a race (one
 * user, one installation) left two personal devices; the next registration of that pair keeps one,
 * moves everything that pointed at the other, and removes it through the normal path.
 *
 * Which one stays: the record the phone reported from most recently, because the app's report cycle
 * is bound to the device id it learned at setup, and then the lowest id (the oldest, usually the one
 * that carries the operator's name and history). An owner that answered `owned` by the user is the
 * only duplicate that is ever removed, and a watch is never one.
 *
 * Order, so an interruption at any step leaves a state the next registration completes and the
 * phone is never without a working registration: dry run (a refusal changes nothing), move the push
 * registration onto the survivor, move every reference, confirm with a second dry run, drop the
 * duplicate's push row, remove the device.
 */
import type { IScopedLogger } from '@dominevo/types'
import {
  PHONE_MERGE_REPOINT_REQUIRED,
  refusalsOf,
} from '../device-manager/container-fold-refusals.js'
import type {
  PersonalDeviceHandle,
  PersonalDeviceMergePorts,
  PersonalDeviceSnapshot,
} from './personal-device-ports.js'

export interface MergeCandidate {
  readonly handle: PersonalDeviceHandle
  readonly snapshot: PersonalDeviceSnapshot
  readonly owned: boolean
}

/** Owned beats unowned, then the latest report (never reported last), then the lowest id. */
export function chooseSurvivor(candidates: readonly MergeCandidate[]): MergeCandidate {
  const [first, ...rest] = candidates
  if (first === undefined) throw new Error('a survivor needs at least one candidate')
  const reported = (c: MergeCandidate): number => c.snapshot.lastReportAt ?? -1
  return rest.reduce((best, next) => {
    if (next.owned !== best.owned) return next.owned ? next : best
    if (reported(next) !== reported(best)) return reported(next) > reported(best) ? next : best
    return next.handle.deviceId < best.handle.deviceId ? next : best
  }, first)
}

/** A duplicate that may be folded: an owned phone-like record, never a watch or a paired device. */
export function isFoldable(survivor: MergeCandidate, other: MergeCandidate): boolean {
  return (
    other.owned &&
    survivor.snapshot.kind !== 'watch' &&
    other.snapshot.kind === survivor.snapshot.kind &&
    other.snapshot.pairedWith === null &&
    survivor.snapshot.pairedWith === null
  )
}

export interface MergeDeps {
  readonly logger: IScopedLogger
  readonly merge: PersonalDeviceMergePorts
  readonly removeDevice: (deviceId: number) => Promise<void>
}

function countsOf(references: readonly { readonly outcome: string }[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const { outcome } of references) counts[outcome] = (counts[outcome] ?? 0) + 1
  return counts
}

/** Fold `duplicate` into `survivor`; true when it is gone. A refusal is logged and changes nothing. */
export async function mergeDuplicate(
  deps: MergeDeps,
  survivorId: number,
  duplicateId: number,
): Promise<boolean> {
  const { logger, merge } = deps
  const tags = { deviceId: duplicateId }
  const input = { fromDeviceId: duplicateId, toDeviceId: survivorId }
  const installed = await merge.installedAddons()
  const preview = await merge.repoint({ ...input, dryRun: true })
  const refusals = refusalsOf(preview, installed, PHONE_MERGE_REPOINT_REQUIRED)
  if (refusals.length > 0) {
    logger.warn('personal device merge refused: nothing was changed', {
      tags,
      meta: { survivorDeviceId: survivorId, reasons: refusals },
    })
    return false
  }
  const push = await merge.movePush(duplicateId, survivorId)
  const done = await merge.repoint({ ...input, dryRun: false })
  const doneRefusals = refusalsOf(done, installed, PHONE_MERGE_REPOINT_REQUIRED)
  if (doneRefusals.length > 0) {
    logger.warn(
      'personal device merge interrupted: the duplicate is kept, the next registration completes it',
      {
        tags,
        meta: { survivorDeviceId: survivorId, reasons: doneRefusals },
      },
    )
    return false
  }
  // Re-read before the removal: a reference that is still there (or a read that failed) keeps the duplicate.
  const confirm = await merge.repoint({ ...input, dryRun: true })
  const unsettled = [
    ...refusalsOf(confirm, installed, PHONE_MERGE_REPOINT_REQUIRED),
    ...confirm.references
      .filter((ref) => ref.outcome === 'would-repoint')
      .map((ref) => `${ref.owner}: ${ref.label} (${ref.refId}) is still there`),
  ]
  if (unsettled.length > 0) {
    logger.warn(
      'personal device merge interrupted: a reference did not move, the duplicate is kept',
      {
        tags,
        meta: { survivorDeviceId: survivorId, reasons: unsettled },
      },
    )
    return false
  }
  await merge.finishPushMove(duplicateId, survivorId)
  await deps.removeDevice(duplicateId)
  logger.info('personal device merged into the surviving record of the same phone', {
    tags,
    meta: {
      survivorDeviceId: survivorId,
      push,
      references: countsOf(done.references),
      settingsLost: done.settingsLost.length,
    },
  })
  return true
}
