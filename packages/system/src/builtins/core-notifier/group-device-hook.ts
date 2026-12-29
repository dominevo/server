/**
 * The notifier groups' `device-removal-hook` (planning#1301). A group names a phone through its app
 * target (`dominevo-app-<deviceId>`), so a phone folded into another (one person, one installation,
 * two records) must keep its place in every group under the survivor's target BEFORE the duplicate is
 * removed: removing it first would make the group lose the member the operator chose.
 *
 * The group keeps nothing per device (no data to delete, no per-device row), so `onDeviceRemoved` and
 * `listDeviceData` answer empty; the only questions are `describeDeviceUse` and the re-point.
 */
import {
  appTargetId,
  type DeviceReference,
  type DeviceRepointedReference,
  type DeviceRepointInput,
  type DeviceRepointResult,
  type DeviceUseResult,
  groupMembersOf,
  type GroupMember,
  type IDeviceRemovalHookProvider,
  type IScopedLogger,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  repointSelector,
  selectionEcho,
  type Target,
} from '@dominevo/types'
import { validateGroupMembers } from './group-instances.js'
import type { GroupQueue } from './group-queue.js'

export interface GroupDeviceHookDeps {
  readonly groups: {
    readonly list: () => Promise<Target[]>
    readonly getById: (id: string) => Promise<Target | null>
    readonly upsert: (target: Target) => Promise<void>
  }
  /** The one queue of everything that writes a group, keyed by group id. */
  readonly writes: GroupQueue
  readonly logger: IScopedLogger
}

/** The provider with the two optional methods this hook always answers. */
export type GroupDeviceHook = IDeviceRemovalHookProvider &
  Required<Pick<IDeviceRemovalHookProvider, 'describeDeviceUse' | 'repointDeviceReferences'>>

type MemberMove =
  | { readonly kind: 'untouched' }
  | { readonly kind: 'refused'; readonly reason: string }
  | {
      readonly kind: 'move'
      readonly members: readonly GroupMember[]
      readonly outcome: 'repointed' | 'merged'
    }

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** A member's fallback list with the removed phone's target replaced; `null` = it would end up empty. */
function movedFallbacks(
  member: GroupMember,
  from: string,
  to: string,
): readonly string[] | undefined | null {
  const refs = member.onlyIfUndelivered
  if (refs === undefined || !refs.includes(from)) return refs
  const moved = [...new Set(refs.map((id) => (id === from ? to : id)))].filter(
    (id) => id !== member.targetId,
  )
  // An emptied list would mean "always tried": the member would be widened, not moved.
  return moved.length === 0 ? null : moved
}

function moveMembers(members: readonly GroupMember[], from: string, to: string): MemberMove {
  const named = members.some((m) => m.targetId === from)
  const fallsBack = members.some((m) => m.onlyIfUndelivered?.includes(from) === true)
  if (!named && !fallsBack) return { kind: 'untouched' }
  const both = named && members.some((m) => m.targetId === to)
  const next: GroupMember[] = []
  for (const member of members) {
    if (member.targetId === from) {
      // The survivor's own row wins when the group names both; otherwise the row moves as it is.
      if (both) continue
      next.push({ ...member, targetId: to })
      continue
    }
    const fallbacks = movedFallbacks(member, from, to)
    if (fallbacks === null) {
      return { kind: 'refused', reason: `${member.targetId} would lose its escalation condition` }
    }
    const { onlyIfUndelivered: _old, ...rest } = member
    next.push(fallbacks === undefined ? member : { ...rest, onlyIfUndelivered: [...fallbacks] })
  }
  try {
    validateGroupMembers({ members: next }, new Set())
  } catch (error: unknown) {
    return { kind: 'refused', reason: errorText(error) }
  }
  return { kind: 'move', members: next, outcome: both ? 'merged' : 'repointed' }
}

function isGroup(target: Target): boolean {
  return target.kind === NOTIFIER_GROUP_KIND
}

export function createGroupDeviceHook(deps: GroupDeviceHookDeps): GroupDeviceHook {
  const { groups, logger } = deps

  async function describeDeviceUse({
    deviceId,
  }: {
    readonly deviceId: number
  }): Promise<DeviceUseResult> {
    const phone = appTargetId(deviceId)
    try {
      const references: DeviceReference[] = (await groups.list())
        .filter(isGroup)
        .filter((g) => groupMembersOf(g.config).members.some((m) => m.targetId === phone))
        .map((g) => ({
          kind: 'notification-rule' as const,
          owner: NOTIFIER_GROUP_ADDON_ID,
          refId: g.id,
          label: g.name,
          effect: 'kept' as const,
        }))
      return { read: 'ok', error: null, references }
    } catch (error: unknown) {
      return { read: 'failed', error: errorText(error), references: [] }
    }
  }

  /** One group's half of a re-point, or null when it has none to make. */
  async function repointGroup(
    groupId: string,
    input: DeviceRepointInput,
  ): Promise<DeviceRepointedReference | null> {
    const { fromDeviceId, toDeviceId, dryRun } = input
    const from = appTargetId(fromDeviceId)
    const to = appTargetId(toDeviceId)
    // Fresh read: the list may be older than another writer's edit, or delete, of the same group.
    const group = await groups.getById(groupId)
    if (group === null) return null
    const read = groupMembersOf(group.config)
    const base = {
      kind: 'notification-rule' as const,
      owner: NOTIFIER_GROUP_ADDON_ID,
      refId: group.id,
      label: group.name,
    }
    if (read.invalid > 0) {
      // A row that cannot be read may be the phone: a rewrite of the rest would drop it.
      return {
        ...base,
        outcome: 'cannot-repoint',
        detail: `${read.invalid} member row(s) cannot be read`,
      }
    }
    const move = moveMembers(read.members, from, to)
    if (move.kind === 'untouched') return null
    if (move.kind === 'refused') {
      logger.warn('group not re-pointed', {
        tags: { deviceId: fromDeviceId },
        meta: { groupId: group.id, to: toDeviceId, reason: move.reason },
      })
      return { ...base, outcome: 'cannot-repoint', detail: move.reason }
    }
    if (dryRun) {
      return {
        ...base,
        outcome: 'would-repoint',
        detail: `${from} becomes ${to}`,
      }
    }
    await groups.upsert({ ...group, config: { ...group.config, members: [...move.members] } })
    logger.info('group re-pointed', {
      tags: { deviceId: fromDeviceId },
      meta: { groupId: group.id, to: toDeviceId, outcome: move.outcome },
    })
    return {
      ...base,
      outcome: move.outcome,
      detail: `${from} became ${to}`,
    }
  }

  async function repointDeviceReferences(input: DeviceRepointInput): Promise<DeviceRepointResult> {
    const references: DeviceRepointedReference[] = []
    try {
      const selects = repointSelector(input)
      for (const listed of (await groups.list()).filter(isGroup)) {
        if (
          !selects({ owner: NOTIFIER_GROUP_ADDON_ID, kind: 'notification-rule', refId: listed.id })
        ) {
          continue
        }
        const done = await deps.writes(listed.id, () => repointGroup(listed.id, input))
        if (done !== null) references.push(done)
      }
      return { read: 'ok', error: null, references, ...selectionEcho(input) }
    } catch (error: unknown) {
      return { read: 'failed', error: errorText(error), references }
    }
  }

  return {
    onDeviceRemoved: async () => ({ counts: {} }),
    listDeviceData: async () => [],
    describeDeviceUse,
    repointDeviceReferences,
  }
}
