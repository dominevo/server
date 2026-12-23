/**
 * What the core-notifier hands the shared notification-target instance door: the `group` kind and the
 * save rule of its body. A group is refused when a member row cannot be read, when a target is listed
 * twice, and when a member is itself a group (nesting is never delivered; the send skips it as well).
 */
import {
  buildNotificationTargetInstances,
  type CapCaller,
  GROUP_LIMIT_PER_OWNER,
  GroupLookSchema,
  type GroupMember,
  GroupMemberSchema,
  groupScopeOf,
  type IIntegrationInstancesProvider,
  type IScopedLogger,
  type NotificationTargetStore,
  type RecordsAccess,
  NOTIFIER_GROUP_KIND,
  type NotificationTargetInstancesSpec,
  type NotificationTargetsRead,
  PERSONAL_GROUP_KEY,
  type Target,
  TARGET_OWNER_KEY,
} from '@dominevo/types'
import { groupRecordKinds, groupTargetKind } from './group-descriptor.js'
import { groupError } from './group-errors.js'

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

/** What the write guard reads beyond the one write it is guarding. */
export interface GroupWriteGuardDeps {
  /** Every notification target with its owner; `unreadable` names a holder that did not answer. */
  readonly readTargets: () => Promise<NotificationTargetsRead>
  /** Every group, as stored. */
  readonly listGroups: () => Promise<readonly Target[]>
  readonly logger: IScopedLogger
}

/** The member rows a form body carries, or `undefined` when it does not touch the members. */
function memberIdsOf(
  values: Readonly<Record<string, unknown>> | undefined,
): readonly string[] | undefined {
  const rows = values?.['members']
  if (!Array.isArray(rows)) return undefined
  return rows.flatMap((row) => {
    const parsed = GroupMemberSchema.safeParse(row)
    return parsed.success ? [parsed.data.targetId] : []
  })
}

/** Without the keys only the door may write: a client can never mark a group personal or move its owner by `personal`. */
function withoutDoorKeys(
  values: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  if (values === undefined) return undefined
  const { [PERSONAL_GROUP_KEY]: _marker, ...rest } = values
  return rest
}

/**
 * The write rules of a PERSONAL group (planning#1259 S2.6), in front of the shared instance door:
 *
 *  - a write by a user marks the group personal (`personal`, from the session, never from the input);
 *    an administrator's input can neither set nor clear the marker;
 *  - the members of a personal group are all the owner's own targets, checked at write: another
 *    user's, a system target, an unknown one is `member-not-owned`, and a member that could not be
 *    checked because a notifier provider did not answer is `member-unverifiable` (refused, never
 *    accepted unread, D49). An administrator editing a user's group is held to the same owner;
 *  - an owner holds at most {@link GROUP_LIMIT_PER_OWNER} groups.
 *
 * An administrator's own group (no marker, an ownerless legacy one included) is not restricted.
 * Delivery re-checks the members of a personal group, because a target can change hands after this.
 */
export function guardGroupWrites(
  provider: IIntegrationInstancesProvider,
  deps: GroupWriteGuardDeps,
): IIntegrationInstancesProvider {
  const refuse = (code: Parameters<typeof groupError>[0], detail: string, by: string): never => {
    deps.logger.warn(`group write refused: ${code}`, { meta: { by, detail } })
    throw groupError(code, 0, detail)
  }

  /** Every member must be a target `ownerId` owns. */
  const requireOwnMembers = async (
    members: readonly string[] | undefined,
    ownerId: string,
    by: string,
  ): Promise<void> => {
    if (members === undefined || members.length === 0) return
    const read = await deps.readTargets()
    const owners = new Map(read.targets.map((target) => [target.id, target.ownerUserId ?? null]))
    for (const targetId of members) {
      if (!owners.has(targetId)) {
        // A holder that could not answer may hold it: neither "yours" nor "unknown" can be said.
        if (read.unreadable.length > 0) refuse('member-unverifiable', targetId, by)
        refuse('member-not-owned', targetId, by)
      }
      if (owners.get(targetId) !== ownerId) refuse('member-not-owned', targetId, by)
    }
  }

  const requireRoom = async (ownerId: string, by: string): Promise<void> => {
    const held = (await deps.listGroups()).filter(
      (group) => groupScopeOf(group.config).ownerUserId === ownerId,
    ).length
    if (held >= GROUP_LIMIT_PER_OWNER) refuse('limit-reached', String(held), by)
  }

  const personalValues = (
    values: Readonly<Record<string, unknown>> | undefined,
  ): Record<string, unknown> => ({ ...withoutDoorKeys(values), [PERSONAL_GROUP_KEY]: true })

  return {
    ...provider,
    createInstance: async (input, ...rest) => {
      const caller: CapCaller | undefined = input.caller
      if (caller === undefined) {
        return provider.createInstance({ ...input, values: withoutDoorKeys(input.values) }, ...rest)
      }
      if (caller.isAdmin) {
        const owner = input.values?.[TARGET_OWNER_KEY]
        await requireRoom(
          typeof owner === 'string' && owner.length > 0 ? owner : caller.userId,
          caller.userId,
        )
        return provider.createInstance({ ...input, values: withoutDoorKeys(input.values) }, ...rest)
      }
      await requireRoom(caller.userId, caller.userId)
      await requireOwnMembers(memberIdsOf(input.values), caller.userId, caller.userId)
      return provider.createInstance({ ...input, values: personalValues(input.values) }, ...rest)
    },
    updateInstance: async (input, ...rest) => {
      const caller: CapCaller | undefined = input.caller
      if (caller === undefined || caller.isAdmin) {
        // An administrator editing a user's group keeps it that user's: its members stay the owner's own.
        const stored = await provider.getInstance({ id: input.id })
        const scope = stored === null ? null : groupScopeOf(stored.formValues)
        if (scope?.personal === true && scope.ownerUserId !== null) {
          await requireOwnMembers(
            memberIdsOf(input.values),
            scope.ownerUserId,
            caller?.userId ?? 'system',
          )
        }
        return provider.updateInstance(
          { ...input, values: withoutDoorKeys(input.values) ?? {} },
          ...rest,
        )
      }
      await requireOwnMembers(memberIdsOf(input.values), caller.userId, caller.userId)
      return provider.updateInstance({ ...input, values: personalValues(input.values) }, ...rest)
    },
  }
}

/** What {@link createGroupDoor} is built from. */
export interface GroupDoorDeps {
  readonly records: Pick<RecordsAccess, 'kind' | 'owner'>
  readonly store: Pick<NotificationTargetStore, 'list'>
  readonly logger: IScopedLogger
  readonly breakGlassAdmin: () => Promise<string | null>
  readonly mintId: () => string
  /** Every notification target with its owner, read WITHOUT going through the door being built. */
  readonly readTargets: (own: IIntegrationInstancesProvider) => Promise<NotificationTargetsRead>
}

/**
 * The instances door of the groups: user-scoped (a user lists, changes and deletes only the rows
 * they own, an administrator every row), the nested-group rule, then the personal-group write
 * guard. One builder, so the addon and its specs run the same door.
 */
export function createGroupDoor(deps: GroupDoorDeps): IIntegrationInstancesProvider {
  const nestedRefused = refuseNestedGroups(
    buildNotificationTargetInstances(deps.records, groupInstancesSpec({ mintId: deps.mintId }), {
      logger: deps.logger,
      breakGlassAdmin: deps.breakGlassAdmin,
      userScoped: true,
    }),
    async () => new Set((await deps.store.list()).map((target) => target.id)),
  )
  return guardGroupWrites(nestedRefused, {
    readTargets: () => deps.readTargets(nestedRefused),
    listGroups: () => deps.store.list(),
    logger: deps.logger,
  })
}
