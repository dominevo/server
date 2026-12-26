/**
 * A person's OWN groups (planning#1600): `listOwn`, `createOwn`, `updateOwn` and `deleteOwn` of
 * `notification-groups`, open to everybody who signed in.
 *
 * `integration-instances` stays an administrator's door. These four go through the SAME registered
 * door behind it (the hub's registry row, the group rules of `createGroupDoor`: the owner stamp, the
 * member rule of D1218, the limit per owner), and add in front of it:
 *
 *  - who: {@link personOf}, from the caller the hub stamped and never from the input;
 *  - what: the input is parsed again, strictly. The router lets an unknown top-level key through,
 *    so a `kind` or an owner in the input is refused here and not ignored;
 *  - whose: {@link requireOwnGroup}, one refusal for a group of somebody else and for none at all.
 *
 * The person acts as a person even when they are an administrator: what they make here is personal,
 * holds only their own notifiers, and somebody else's group is refused to them like to anybody.
 */
import { isDeepStrictEqual } from 'node:util'
import {
  type CapCaller,
  type CreateOwnGroupInput,
  CreateOwnGroupInputSchema,
  forbiddenError,
  GroupImageSchema,
  groupMembersOf,
  groupScopeOf,
  HexColorSchema,
  type ICapabilityRegistry,
  type IIntegrationInstancesProvider,
  type INotificationGroupsProvider,
  type IntegrationInstance,
  type IScopedLogger,
  integrationInstancesCapability,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  NotificationGlyphSchema,
  type OwnGroup,
  OwnGroupRefSchema,
  type OwnGroupSettings,
  type Target,
  UpdateOwnGroupInputSchema,
} from '@dominevo/types'
import type { z } from 'zod'
import { requireGroupAccess } from './group-access.js'
import { groupError } from './group-errors.js'
import { GroupSendLimiter } from './group-send-limiter.js'

/** How often one person may call the methods of their own, reads and writes apart. */
export interface OwnGroupLimits {
  readonly read: Pick<GroupSendLimiter, 'admit'>
  readonly write: Pick<GroupSendLimiter, 'admit'>
}

/** A form saved again and again fits; a loop does not. In memory, one bucket per person. */
export function ownGroupLimits(): OwnGroupLimits {
  return {
    read: new GroupSendLimiter({ burst: 60, refillMs: 1_000 }),
    write: new GroupSendLimiter({ burst: 20, refillMs: 3_000 }),
  }
}

export interface OwnGroupsDeps {
  readonly groups: { readonly getById: (id: string) => Promise<Target | null> }
  /** The REGISTERED instances door of the groups, with its hub half; throws while there is none. */
  readonly door: () => IIntegrationInstancesProvider
  readonly limits: OwnGroupLimits
  readonly now?: () => number
  readonly logger: IScopedLogger
}

/**
 * The groups' own instances as the hub REGISTERED them, with the hub half of a create, a change and
 * a delete (the registry row, the link guard, the events). The in-process api does not answer those
 * calls, it sends them on to the mesh, so the registry is asked (as `core-blocks` does).
 */
export function registeredGroupDoor(
  registry: Pick<ICapabilityRegistry, 'getProviderByAddon'> | undefined,
): IIntegrationInstancesProvider {
  const door = registry?.getProviderByAddon<IIntegrationInstancesProvider>(
    integrationInstancesCapability.name,
    NOTIFIER_GROUP_ADDON_ID,
  )
  if (door === undefined || door === null) {
    throw new Error('The notification groups are not ready yet: try again in a moment')
  }
  return door
}

export type OwnGroupsProvider = Pick<
  INotificationGroupsProvider,
  'listOwn' | 'createOwn' | 'updateOwn' | 'deleteOwn'
>

/** The person behind a call: what they are allowed as an administrator does not travel with them. */
interface Person {
  readonly caller: CapCaller
}

/** The longest setting name a refusal repeats back. */
const SETTING_NAME_MAX = 60

function personOf(caller: CapCaller | undefined, action: string, logger: IScopedLogger): Person {
  const refuse = (reason: string): never => {
    logger.warn(`own group ${action} refused: ${reason}`, { meta: { by: caller?.userId ?? null } })
    throw forbiddenError(reason)
  }
  if (caller === undefined || caller.userId === '') return refuse('sign in first')
  if (caller.deviceBinding !== undefined) {
    return refuse('a device credential has no notification groups of its own')
  }
  if (caller.shareView === true || caller.viaToken === true) {
    return refuse('only a signed-in person has notification groups of their own')
  }
  // The hub stamps an administrator who signed in, and gives everybody else who did a feature list. A token has neither.
  if (caller.isAdmin ? caller.interactive !== true : caller.features === undefined) {
    return refuse('only a signed-in person has notification groups of their own')
  }
  return { caller: { userId: caller.userId, isAdmin: false } }
}

/**
 * Theirs is the MARKED group. An unmarked one is a house group, made by an administrator with
 * anybody's notifiers in it: it stays out of these methods even for its owner, who may have stopped
 * being an administrator since.
 */
function isOwn(person: Person, config: Readonly<Record<string, unknown>>): boolean {
  const { ownerUserId, personal } = groupScopeOf(config)
  return ownerUserId === person.caller.userId && personal
}

/** `glyph` and `color` as the door takes them: an empty text takes the stored one off. */
function valuesOf(settings: OwnGroupSettings): Record<string, unknown> {
  return {
    ...(settings.glyph === undefined ? {} : { glyph: settings.glyph ?? '' }),
    ...(settings.color === undefined ? {} : { color: settings.color ?? '' }),
    ...(settings.members === undefined ? {} : { members: settings.members }),
  }
}

export function createOwnGroups(deps: OwnGroupsDeps): OwnGroupsProvider {
  const { logger } = deps

  /** Who calls, and whether they may again so soon: before anything is read or parsed. */
  function admitted(
    caller: CapCaller | undefined,
    action: string,
    bucket: keyof OwnGroupLimits,
  ): Person {
    const person = personOf(caller, action, logger)
    const { userId } = person.caller
    const verdict = deps.limits[bucket].admit(userId, (deps.now ?? Date.now)())
    if (verdict.allowed) return person
    logger.warn(`own group ${action} refused: rate limited`, {
      meta: { by: userId, retryAfterMs: verdict.retryAfterMs },
    })
    throw groupError('rate-limited', Math.ceil(verdict.retryAfterMs / 1000))
  }

  function refuseSetting(setting: string, action: string, person: Person): never {
    const named = setting.slice(0, SETTING_NAME_MAX)
    logger.warn(`own group ${action} refused: a setting it may not carry`, {
      meta: { by: person.caller.userId, setting: named },
    })
    throw groupError('setting-refused', 0, named)
  }

  /** The input without the caller, parsed strictly: an unknown key is refused by its name. */
  function parsed<T>(schema: z.ZodType<T>, input: object, action: string, person: Person): T {
    const { caller: _caller, ...sent } = { caller: undefined, ...input }
    const read = schema.safeParse(sent)
    if (read.success) return read.data
    const issue = read.error.issues[0]
    const setting =
      issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : (issue?.path ?? []).join('.')
    return refuseSetting(setting === '' ? 'input' : setting, action, person)
  }

  /**
   * "Only while the alarm is armed" would tell a person the state of a panel nobody checked they may
   * see, so a person cannot add it. One an administrator set stays when the row comes back unchanged.
   */
  function requireNoNewAlarm(
    settings: OwnGroupSettings,
    stored: Target | null,
    action: string,
    person: Person,
  ): void {
    const before = new Map(
      groupMembersOf(stored?.config ?? {}).members.map((member) => [member.targetId, member.when]),
    )
    for (const member of settings.members ?? []) {
      if (member.when?.kind !== 'alarm') continue
      if (!isDeepStrictEqual(before.get(member.targetId), member.when)) {
        refuseSetting('members.when.alarm', action, person)
      }
    }
  }

  async function requireOwnGroup(groupId: string, person: Person, action: string): Promise<Target> {
    const group = await requireGroupAccess(deps, groupId, person.caller, action)
    if (!isOwn(person, group.config)) {
      logger.warn(`own group ${action} refused: a house group`, {
        meta: { groupId, by: person.caller.userId },
      })
      throw groupError('not-allowed')
    }
    return group
  }

  function ownGroupOf(instance: IntegrationInstance): OwnGroup {
    const { formValues } = instance
    const read = groupMembersOf(formValues)
    if (read.invalid > 0) {
      logger.warn('own groups: member rows that cannot be read are left out', {
        meta: { groupId: instance.id, rows: read.invalid },
      })
    }
    const glyph = NotificationGlyphSchema.safeParse(formValues['glyph'])
    const color = HexColorSchema.safeParse(formValues['color'])
    const image = GroupImageSchema.safeParse(formValues['image'])
    const { hasAppMember, hasMagicCode } = formValues
    return {
      id: instance.id,
      name: instance.name,
      enabled: instance.enabled !== false,
      glyph: glyph.success ? glyph.data : null,
      color: color.success ? color.data : null,
      image: image.success ? image.data : null,
      members: [...read.members],
      ...(typeof hasAppMember === 'boolean' ? { hasAppMember } : {}),
      ...(typeof hasMagicCode === 'boolean' ? { hasMagicCode } : {}),
    }
  }

  return {
    listOwn: async (input) => {
      const person = admitted(input.caller, 'list', 'read')
      const rows = await deps.door().listInstances({ caller: person.caller })
      return { groups: rows.filter((row) => isOwn(person, row.formValues)).map(ownGroupOf) }
    },
    createOwn: async (input) => {
      const person = admitted(input.caller, 'create', 'write')
      const { name, settings }: CreateOwnGroupInput = parsed(
        CreateOwnGroupInputSchema,
        input,
        'create',
        person,
      )
      requireNoNewAlarm(settings, null, 'create', person)
      const { id } = await deps.door().createInstance({
        name,
        kind: NOTIFIER_GROUP_KIND,
        values: valuesOf(settings),
        caller: person.caller,
      })
      return { id }
    },
    updateOwn: async (input) => {
      const person = admitted(input.caller, 'update', 'write')
      const { groupId, name, settings } = parsed(UpdateOwnGroupInputSchema, input, 'update', person)
      const stored = await requireOwnGroup(groupId, person, 'update')
      requireNoNewAlarm(settings, stored, 'update', person)
      await deps.door().updateInstance({
        id: groupId,
        ...(name === undefined ? {} : { name }),
        values: valuesOf(settings),
        caller: person.caller,
      })
      return { ok: true }
    },
    deleteOwn: async (input) => {
      const person = admitted(input.caller, 'delete', 'write')
      const { groupId } = parsed(OwnGroupRefSchema, input, 'delete', person)
      await requireOwnGroup(groupId, person, 'delete')
      await deps.door().deleteInstance({ id: groupId, caller: person.caller })
      return { ok: true }
    },
  }
}
