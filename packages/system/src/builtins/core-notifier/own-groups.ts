/**
 * A person's OWN groups (planning#1600): `listOwn`, `createOwn`, `updateOwn` and `deleteOwn` of
 * `notification-groups`, open to everybody who signed in.
 *
 * `integration-instances` stays an administrator's door. These four go through the SAME registered
 * door behind it (the hub's registry row, the group rules of `createGroupDoor`: the owner stamp, the
 * member rule of D1218, the limit per owner), and add in front of it:
 *
 *  - who: `personOf` (`own-person.ts`), from the caller the hub stamped and never from the input;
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
  GroupImageSchema,
  groupMembersOf,
  groupScopeOf,
  HexColorSchema,
  type IIntegrationInstancesProvider,
  type INotificationGroupsProvider,
  type IntegrationInstance,
  type IScopedLogger,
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
import {
  admitPerson,
  type OwnCallLimits,
  type OwnThings,
  parseStrictly,
  type Person,
  shownSetting,
} from './own-person.js'

const OWN_GROUPS: OwnThings = { one: 'own group', many: 'notification groups', error: groupError }

export interface OwnGroupsDeps {
  readonly groups: { readonly getById: (id: string) => Promise<Target | null> }
  /** The REGISTERED instances door of the groups, with its hub half; throws while there is none. */
  readonly door: () => IIntegrationInstancesProvider
  readonly limits: OwnCallLimits
  readonly now?: () => number
  readonly logger: IScopedLogger
}

export type OwnGroupsProvider = Pick<
  INotificationGroupsProvider,
  'listOwn' | 'createOwn' | 'updateOwn' | 'deleteOwn'
>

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
  const admitted = (
    caller: CapCaller | undefined,
    action: string,
    bucket: keyof OwnCallLimits,
  ): Person => admitPerson(deps, OWN_GROUPS, caller, action, bucket)

  function refuseSetting(setting: string, action: string, person: Person): never {
    const named = shownSetting(setting)
    logger.warn(`own group ${action} refused: a setting it may not carry`, {
      meta: { by: person.caller.userId, setting: named },
    })
    throw groupError('setting-refused', 0, named)
  }

  const parsed = <T>(schema: z.ZodType<T>, input: object, action: string, person: Person): T =>
    parseStrictly(schema, input, (setting) => refuseSetting(setting, action, person))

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
