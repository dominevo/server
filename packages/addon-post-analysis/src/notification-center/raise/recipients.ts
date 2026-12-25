/**
 * Who a raise is for (planning#1504): one recipient of the call, turned into the targets a row is
 * written for, or into the typed reason it is not.
 *
 * A `user` recipient is that person's PERSONAL DEVICES: the targets they own of the app's kind
 * (`DOMINEVO_APP_TARGET_KIND`, the app on a phone or tablet). Owning a target is not enough: an
 * administrator owns the speakers, the messaging targets, the e-mail and the groups, and those are
 * reached only when they are named by id (planning#1574). Disabled devices are left out; a person
 * with none left is answered `no-target`. Absent from a catalogue that
 * was only partly read is not absent: the holder that did not answer may own the target, so the
 * answer is a failure the caller raises again, never a refusal. That holds for a person too: the
 * targets that were read are queued, and the caller is still told that some may be missing
 * (`partial`), so it raises again and the rows already there answer `duplicate`.
 */
import type { ArtifactReadPolicy, NotificationSendRecipient } from '@dominevo/types'
import { DOMINEVO_APP_TARGET_KIND } from '@dominevo/types'
import type { NcTargetRef, NcUnreadableHolder } from '../dispatcher.js'

/** The target catalogue as one read of it answered. */
export interface NcRaiseCatalogue {
  readonly targets: readonly NcTargetRef[]
  /** Holders whose targets could not be read: the catalogue is partial while this is not empty. */
  readonly unreadable: readonly NcUnreadableHolder[]
}

export type NcRaiseRecipientRefusal = 'unknown-target' | 'target-disabled' | 'no-target'

export type NcRaiseResolved =
  | {
      readonly kind: 'targets'
      readonly targets: readonly NcTargetRef[]
      /** Set when a holder did not answer: this person may own targets that were not read. */
      readonly partial?: string
    }
  | {
      readonly kind: 'refused'
      readonly reason: NcRaiseRecipientRefusal
      readonly targetId?: string
    }
  | { readonly kind: 'failed'; readonly error: string; readonly targetId?: string }

export const RAISE_CATALOGUE_PARTIAL = 'the target catalogue was only partly read'

export function resolveRaiseRecipient(
  recipient: NotificationSendRecipient,
  catalogue: NcRaiseCatalogue,
): NcRaiseResolved {
  const partial = catalogue.unreadable.length > 0
  if (recipient.kind === 'target') {
    const target = catalogue.targets.find((candidate) => candidate.id === recipient.targetId)
    if (target === undefined) {
      return partial
        ? { kind: 'failed', error: RAISE_CATALOGUE_PARTIAL, targetId: recipient.targetId }
        : { kind: 'refused', reason: 'unknown-target', targetId: recipient.targetId }
    }
    if (!target.enabled) {
      return { kind: 'refused', reason: 'target-disabled', targetId: target.id }
    }
    return { kind: 'targets', targets: [target] }
  }
  const own = catalogue.targets.filter(
    (candidate) =>
      candidate.ownerUserId === recipient.userId &&
      candidate.kind === DOMINEVO_APP_TARGET_KIND &&
      candidate.enabled,
  )
  if (own.length > 0) {
    return {
      kind: 'targets',
      targets: own,
      ...(partial ? { partial: RAISE_CATALOGUE_PARTIAL } : {}),
    }
  }
  return partial
    ? { kind: 'failed', error: RAISE_CATALOGUE_PARTIAL }
    : { kind: 'refused', reason: 'no-target' }
}

/** May the person behind this target read a file under this read policy? */
export function raisedMediaReadableBy(read: ArtifactReadPolicy, target: NcTargetRef): boolean {
  if (read.kind === 'signed-in') return true
  return target.ownerUserId !== undefined && read.userIds.includes(target.ownerUserId)
}
