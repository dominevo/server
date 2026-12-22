/**
 * What the core-notifier hands the shared notification-target instance door: the `group` kind and the
 * save rule of its body. A group is refused when a member row cannot be read, when a target is listed
 * twice, and when a member is itself a group (nesting is never delivered; the send skips it as well).
 */
import {
  GroupLookSchema,
  type GroupMember,
  GroupMemberSchema,
  type IIntegrationInstancesProvider,
  NOTIFIER_GROUP_KIND,
  type NotificationTargetInstancesSpec,
} from '@dominevo/types'
import { groupRecordKinds, groupTargetKind } from './group-descriptor.js'

/** The admin widget that draws the member editor of a group (a generic id the client maps to a component). */
export const GROUP_MEMBERS_WIDGET = 'notifier/group-members'

export interface GroupInstancesDeps {
  readonly mintId: () => string
  /** The ids of the groups as last read. */
}

/** The members of a form body, or the reason the body cannot be saved. */
export function validateGroupMembers(
  config: Readonly<Record<string, unknown>>,
  groupIds: ReadonlySet<string>,
): readonly GroupMember[] {
  const rows = config['members']
  if (rows === undefined) return []
  if (!Array.isArray(rows)) throw new Error('A group needs a list of members')
  const members: GroupMember[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const parsed = GroupMemberSchema.safeParse(row)
    if (!parsed.success) throw new Error('A group member row is not valid: it needs a notifier')
    const { targetId } = parsed.data
    if (seen.has(targetId)) throw new Error(`The notifier ${targetId} is listed twice`)
    seen.add(targetId)
    if (groupIds.has(targetId)) throw new Error('A group cannot contain another group')
    // A fallback is decided from the outcomes of the members BEFORE it: one that names a later
    // member, or one that is not in the group, would be sent every time.
    for (const primary of parsed.data.onlyIfUndelivered ?? []) {
      if (primary === targetId || !seen.has(primary)) {
        throw new Error(
          `The notifier ${targetId} can only be a fallback for a member listed before it (${primary} is not)`,
        )
      }
    }
    members.push(parsed.data)
  }
  return members
}

/**
 * The look of a form body (icon, colour), or the reason it cannot be saved. The image is not a form
 * value (only the image methods write it, and `withGroupLook` drops a form one), so a stored image,
 * the legacy `{hash,mime}` shape included, never blocks an ordinary edit.
 */
export function validateGroupLook(config: Readonly<Record<string, unknown>>): void {
  const look = Object.fromEntries(
    ['glyph', 'color'].flatMap((key) =>
      config[key] === undefined || config[key] === '' || config[key] === null
        ? []
        : [[key, config[key]]],
    ),
  )
  if (!GroupLookSchema.safeParse(look).success) {
    throw new Error('A group look needs a known icon, and a #RRGGBB colour')
  }
}

/** The save rule that needs no other record: rows readable, no duplicate. Nesting is checked against the store. */
const NO_GROUPS: ReadonlySet<string> = new Set()

export function groupInstancesSpec(deps: GroupInstancesDeps): NotificationTargetInstancesSpec {
  return {
    descriptors: [groupTargetKind()],
    kinds: groupRecordKinds,
    mintId: deps.mintId,
    canProbe: () => false,
    widgets: (kind) =>
      kind === NOTIFIER_GROUP_KIND
        ? [{ id: GROUP_MEMBERS_WIDGET, placement: 'connection' }]
        : undefined,
    validate: ({ kind, config }) => {
      if (kind !== NOTIFIER_GROUP_KIND) return undefined
      validateGroupMembers(config, NO_GROUPS)
      validateGroupLook(config)
      return undefined
    },
  }
}

/**
 * The instances provider with the nested-group rule in front of every write: the ids of the groups
 * are read from the store (async), so the rule is a step before `createInstance` / `updateInstance`
 * rather than the synchronous save rule of the spec.
 */
export function refuseNestedGroups(
  provider: IIntegrationInstancesProvider,
  listGroupIds: () => Promise<ReadonlySet<string>>,
): IIntegrationInstancesProvider {
  const check = async (values: Readonly<Record<string, unknown>> | undefined): Promise<void> => {
    if (values === undefined) return
    validateGroupMembers(values, await listGroupIds())
  }
  return {
    ...provider,
    createInstance: async (input, ...rest) => {
      await check(input.values)
      return provider.createInstance(input, ...rest)
    },
    updateInstance: async (input, ...rest) => {
      await check(input.values)
      return provider.updateInstance(input, ...rest)
    },
  }
}

/**
 * The instances provider that lets go of a group's image artifacts once the group is deleted. The
 * group goes first; a release that fails is logged by `release` and caught by the boot reconcile.
 */
export function releaseImageOnDelete(
  provider: IIntegrationInstancesProvider,
  release: (groupId: string) => Promise<void>,
): IIntegrationInstancesProvider {
  return {
    ...provider,
    deleteInstance: async (input, ...rest) => {
      const out = await provider.deleteInstance(input, ...rest)
      await release(input.id)
      return out
    },
  }
}
