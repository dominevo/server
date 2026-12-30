/**
 * The notification targets the dispatcher can send to, read as INSTANCES of the function cap
 * `notification-output` (epic #440, step 6; D1013 rule 5). A rule's `targetId` is the instance id, the
 * send still goes to `notificationOutput.send({ addonId, targetId })`, so a rule saved before this
 * change keeps resolving.
 *
 * A provider that could not be read is never an empty list (D315, D49): its holder is NAMED in the
 * answer, so one broken holder cannot stall delivery to the healthy ones, and a target missing from a
 * partial answer is transient (retried), never "deleted". Nothing readable at all is an error.
 */
import {
  DOMINEVO_APP_TARGET_KIND,
  deliverableFields,
  type GroupMember,
  groupMembersOf,
  type InstanceSource,
  instancesOfCap,
  NOTIFIER_GROUP_KIND,
  type TargetKind,
  targetLateMediaOf,
} from '@dominevo/types'
import type { NcTargetRef, NcUnreadableHolder } from '../../notification-center/dispatcher.js'

const NOTIFICATION_OUTPUT = 'notification-output'

/** What the dispatcher takes from a KIND: the budgets its caps and delivery parameters declare. */
export type NcKindBudgets = Pick<TargetKind, 'kind' | 'caps' | 'deliveryParams'>

/** The readable targets, and the holders that could not be read. */
export interface NcTargetRead {
  readonly targets: readonly NcTargetRef[]
  readonly unreadable: readonly NcUnreadableHolder[]
}

/** What one notification to this kind carries, when it takes pictures at all. */
function attachmentRoomOf(kind: NcKindBudgets | undefined): Pick<NcTargetRef, 'attachmentRoom'> {
  // A group's own descriptor is no evidence: what it can show is each member's kind.
  if (kind === undefined || kind.kind === NOTIFIER_GROUP_KIND) return {}
  const { mediaTypes, max } = kind.caps.attachments
  return mediaTypes.includes('image') ? { attachmentRoom: { max, mediaTypes } } : {}
}

/** Whether a tap on this kind never asks for the phone's unlock. An undescribed kind is unknown: no. */
function kindDiscardsUnlock(kind: NcKindBudgets | undefined): boolean {
  if (kind === undefined || kind.kind === NOTIFIER_GROUP_KIND) return false
  // The app asks for the unlock without declaring it: its sender forwards the raw actions.
  return kind.kind !== DOMINEVO_APP_TARGET_KIND && kind.caps.actionUnlock !== true
}

/** The groups whose members all discard the unlock, marked as their members are. */
function withGroupUnlock(targets: readonly NcTargetRef[]): readonly NcTargetRef[] {
  const discarding = new Set(targets.filter((t) => t.discardsUnlock === true).map((t) => t.id))
  return targets.map((target) => {
    const members = target.memberIds ?? []
    return members.length > 0 && members.every((id) => discarding.has(id))
      ? { ...target, discardsUnlock: true }
      : target
  })
}

/** See {@link NcTargetRef.memberFloors}. */
function memberFloorsOf(members: readonly GroupMember[]): Pick<NcTargetRef, 'memberFloors'> {
  const floors = new Map<string, number>()
  for (const { targetId, enabled, minPriority } of members) {
    if (enabled === false) floors.set(targetId, Number.POSITIVE_INFINITY)
    else if (minPriority !== undefined) floors.set(targetId, minPriority)
  }
  return floors.size === 0 ? {} : { memberFloors: floors }
}

/** Every readable target as the dispatcher sees it, with the budgets its KIND declares. */
export async function readNcTargets(
  source: InstanceSource,
  kinds: readonly NcKindBudgets[],
): Promise<NcTargetRead> {
  const { instances, unreadable } = await instancesOfCap(source, NOTIFICATION_OUTPUT)
  if (instances.length === 0 && unreadable.length > 0) {
    throw new Error(
      `notification targets unreadable from ${unreadable.map((u) => `${u.addonId} (${u.error})`).join(', ')}`,
    )
  }
  const byKind = new Map(kinds.map((kind) => [kind.kind, kind]))
  const targets = instances.map(({ addonId, kind, instance }): NcTargetRef => {
    const declared = byKind.get(kind.id)
    const owner = instance.formValues['ownerUserId']
    const deliveryParams = declared?.deliveryParams
    const limit = instance.formValues['maxConcurrent']
    const lateMedia = targetLateMediaOf(instance)
    const members =
      kind.id === NOTIFIER_GROUP_KIND ? groupMembersOf(instance.formValues).members : null
    return {
      id: instance.id,
      addonId,
      name: instance.name,
      kind: kind.id,
      enabled: instance.enabled !== false,
      ...(typeof owner === 'string' && owner.length > 0 ? { ownerUserId: owner } : {}),
      ...(declared !== undefined ? { bodyMaxLen: declared.caps.bodyMaxLen } : {}),
      ...(declared !== undefined ? { maxActions: declared.caps.actions } : {}),
      ...(declared?.caps.attachments.mediaTypes.includes('live-grant') === true
        ? { liveGrant: true as const }
        : {}),
      ...(declared?.caps.attachments.mediaTypes.includes('controls-grant') === true
        ? { controlsGrant: true as const }
        : {}),
      ...(kindDiscardsUnlock(declared) ? { discardsUnlock: true as const } : {}),
      ...attachmentRoomOf(declared),
      // A group's members, so a live view is minted per member (planning#1259).
      ...(members === null
        ? {}
        : { memberIds: members.map((m) => m.targetId), ...memberFloorsOf(members) }),
      ...(members?.some((m) => m.onlyIfUndelivered !== undefined) === true
        ? { hasFallbackMembers: true as const }
        : {}),
      ...(lateMedia === undefined ? {} : { lateMedia }),
      // #483: what this target delivers, from its kind's ONE declaration.
      ...(declared !== undefined ? { fields: deliverableFields(declared.caps) } : {}),
      ...(deliveryParams !== undefined && deliveryParams.length > 0 ? { deliveryParams } : {}),
      // An in-flight bound the operator set on the target; absent or not a positive whole number = none.
      ...(typeof limit === 'number' && Number.isInteger(limit) && limit > 0
        ? { maxConcurrent: limit }
        : {}),
    }
  })
  return {
    targets: withGroupUnlock(targets),
    unreadable: unreadable.map((u) => ({ addonId: u.addonId, error: u.error })),
  }
}
