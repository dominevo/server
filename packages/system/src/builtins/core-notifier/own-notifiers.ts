/**
 * A person's OWN notifiers (planning#1600): the `*OwnNotifier` methods of `notification-groups`,
 * open to everybody who signed in, with the rules of the own groups (`own-groups.ts`).
 *
 * They go through the REGISTERED instances door of the `notifiers` addon, which stamps the owner and
 * filters every row on it, and add in front of it:
 *
 *  - who and how often: `admitPerson`;
 *  - what: a value the form of the notifier's kind does not have is refused, the owner included. A
 *    link to another instance (a mail sender) is an administrator's to pick, and a stored secret is
 *    named only by the row that holds it;
 *  - whose: one refusal for a notifier of somebody else and for none at all.
 */
import { isDeepStrictEqual } from 'node:util'
import {
  type CapCaller,
  CreateOwnNotifierInputSchema,
  type IIntegrationInstancesProvider,
  type INotificationGroupsProvider,
  type IntegrationInstance,
  type IScopedLogger,
  type OwnNotifier,
  OwnNotifierRefSchema,
  type OwnNotifierSettings,
  type OwnNotifierTestResult,
  OWN_NOTIFIERS_MAX,
  TARGET_OWNER_KEY,
  targetOwnerOf,
  UpdateOwnNotifierInputSchema,
  userError,
} from '@dominevo/types'
import type { z } from 'zod'
import { createGroupQueue } from './group-queue.js'
import { GroupSendLimiter } from './group-send-limiter.js'
import {
  admitPerson,
  type OwnCallLimits,
  ownCallLimits,
  type OwnThings,
  parseStrictly,
  type Person,
  shownSetting,
} from './own-person.js'

/** The longest reason of a failed test a person is shown. */
const TEST_ERROR_MAX = 200

export type OwnNotifierErrorCode =
  | 'not-allowed'
  | 'setting-refused'
  | 'limit-reached'
  | 'rate-limited'

function notifierError(code: OwnNotifierErrorCode, retryAfterSec = 0, setting = ''): Error {
  switch (code) {
    case 'not-allowed':
      return userError('own-notifier.not-allowed', undefined, 'This is not one of your notifiers')
    case 'setting-refused':
      return userError(
        'own-notifier.setting-refused',
        { setting },
        `${setting} cannot be set on a notifier of your own, or is over its limit: nothing was saved`,
      )
    case 'limit-reached':
      return userError(
        'own-notifier.limit-reached',
        { max: OWN_NOTIFIERS_MAX },
        `You already have ${OWN_NOTIFIERS_MAX} notifiers, the most one person can have`,
      )
    case 'rate-limited':
      return userError(
        'own-notifier.rate-limited',
        { retryAfter: retryAfterSec },
        `Too many requests: try again in ${retryAfterSec} s`,
      )
  }
}

const OWN_NOTIFIERS: OwnThings = { one: 'own notifier', many: 'notifiers', error: notifierError }

/** A test sends a message out of the house: rarer than a write. */
export interface OwnNotifierLimits extends OwnCallLimits {
  readonly test: Pick<GroupSendLimiter, 'admit'>
}

export function ownNotifierLimits(): OwnNotifierLimits {
  return { ...ownCallLimits(), test: new GroupSendLimiter({ burst: 5, refillMs: 10_000 }) }
}

export interface OwnNotifiersDeps {
  /** The REGISTERED instances door of the notifiers addon; throws while there is none. */
  readonly door: () => IIntegrationInstancesProvider
  readonly limits: OwnNotifierLimits
  readonly now?: () => number
  readonly logger: IScopedLogger
}

export type OwnNotifiersProvider = Pick<
  INotificationGroupsProvider,
  | 'listOwnNotifiers'
  | 'createOwnNotifier'
  | 'updateOwnNotifier'
  | 'deleteOwnNotifier'
  | 'testOwnNotifier'
>

/** The fields of a kind's form a person may fill, and those that pick another instance. */
interface KindFields {
  readonly plain: ReadonlySet<string>
  readonly links: ReadonlySet<string>
}

/** Every keychain reference inside `value`, whatever its depth. */
function secretRefsIn(value: unknown): readonly string[] {
  if (Array.isArray(value)) return value.flatMap(secretRefsIn)
  if (typeof value !== 'object' || value === null) return []
  const ref: unknown = Reflect.get(value, '$secret')
  return [...(typeof ref === 'string' ? [ref] : []), ...Object.values(value).flatMap(secretRefsIn)]
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

export function createOwnNotifiers(deps: OwnNotifiersDeps): OwnNotifiersProvider {
  const { logger } = deps
  /** The count and the create are one step per person. */
  const perOwner = createGroupQueue()

  const admitted = (
    caller: CapCaller | undefined,
    action: string,
    bucket: keyof OwnCallLimits,
  ): Person => admitPerson(deps, OWN_NOTIFIERS, caller, action, bucket)

  function refuseSetting(setting: string, action: string, person: Person): never {
    const named = shownSetting(setting)
    logger.warn(`own notifier ${action} refused: a setting it may not carry`, {
      meta: { by: person.caller.userId, setting: named },
    })
    throw notifierError('setting-refused', 0, named)
  }

  const parsed = <T>(schema: z.ZodType<T>, input: object, action: string, person: Person): T =>
    parseStrictly(schema, input, (setting) => refuseSetting(setting, action, person))

  async function fieldsOf(kind: string): Promise<KindFields | null> {
    const door = deps.door()
    const { kinds = [] } = await door.describe()
    if (!kinds.some((known) => known.id === kind)) return null
    const form = await door.instanceFormSchema({ id: null, kind })
    const fields = (form?.sections ?? []).flatMap((section) => section.fields)
    const keysOf = (links: boolean): ReadonlySet<string> =>
      new Set(
        fields.flatMap((field) =>
          field.type !== 'info' && (field.type === 'instance-select') === links ? [field.key] : [],
        ),
      )
    return { plain: keysOf(false), links: keysOf(true) }
  }

  async function requireSettings(
    settings: OwnNotifierSettings,
    kind: string,
    stored: Readonly<Record<string, unknown>>,
    action: string,
    person: Person,
  ): Promise<void> {
    const fields = await fieldsOf(kind)
    if (fields === null) return refuseSetting('kind', action, person)
    const refs = new Set(secretRefsIn(stored))
    for (const [key, value] of Object.entries(settings)) {
      const known =
        key !== TARGET_OWNER_KEY &&
        (fields.plain.has(key) ||
          (fields.links.has(key) &&
            (person.isAdministrator || isEmpty(value) || isDeepStrictEqual(value, stored[key]))))
      if (!known || secretRefsIn(value).some((ref) => !refs.has(ref))) {
        refuseSetting(key, action, person)
      }
    }
  }

  async function requireOwn(
    notifierId: string,
    person: Person,
    action: string,
  ): Promise<IntegrationInstance> {
    const row = await deps.door().getInstance({ id: notifierId, caller: person.caller })
    if (row !== null && targetOwnerOf(row) === person.caller.userId) return row
    logger.warn(`own notifier ${action} refused: not theirs, or none`, {
      meta: { notifierId, by: person.caller.userId },
    })
    throw notifierError('not-allowed')
  }

  async function ownRows(person: Person): Promise<readonly IntegrationInstance[]> {
    const rows = await deps.door().listInstances({ caller: person.caller })
    return rows.filter((row) => targetOwnerOf(row) === person.caller.userId)
  }

  function ownNotifierOf(row: IntegrationInstance): OwnNotifier[] {
    if (row.kind === undefined) return []
    const { [TARGET_OWNER_KEY]: _owner, ...settings } = row.formValues
    const { id, name, kind } = row
    return [{ id, name, kind, enabled: row.enabled !== false, settings }]
  }

  function testResultOf(
    answer: Awaited<ReturnType<NonNullable<IIntegrationInstancesProvider['testInstance']>>>,
  ): OwnNotifierTestResult {
    if (answer.success) return { outcome: 'delivered' }
    if (answer.status === 'unsupported') return { outcome: 'untestable' }
    const error = answer.error?.slice(0, TEST_ERROR_MAX)
    return { outcome: 'failed', ...(error === undefined ? {} : { error }) }
  }

  return {
    listOwnNotifiers: async (input) => {
      const person = admitted(input.caller, 'list', 'read')
      return { notifiers: (await ownRows(person)).flatMap(ownNotifierOf) }
    },
    createOwnNotifier: async (input) => {
      const person = admitted(input.caller, 'create', 'write')
      const { caller } = person
      const wanted = parsed(CreateOwnNotifierInputSchema, input, 'create', person)
      await requireSettings(wanted.settings, wanted.kind, {}, 'create', person)
      return perOwner(caller.userId, async () => {
        if ((await ownRows(person)).length >= OWN_NOTIFIERS_MAX) {
          logger.warn('own notifier create refused: limit reached', { meta: { by: caller.userId } })
          throw notifierError('limit-reached')
        }
        const { name, kind, settings } = wanted
        const { id } = await deps.door().createInstance({ name, kind, values: settings, caller })
        if (wanted.enabled === false) {
          await deps.door().setInstanceEnabled({ id, enabled: false, caller })
        }
        return { id }
      })
    },
    updateOwnNotifier: async (input) => {
      const person = admitted(input.caller, 'update', 'write')
      const { caller } = person
      const { notifierId, name, settings, enabled } = parsed(
        UpdateOwnNotifierInputSchema,
        input,
        'update',
        person,
      )
      const stored = await requireOwn(notifierId, person, 'update')
      if (settings !== undefined) {
        await requireSettings(settings, stored.kind ?? '', stored.formValues, 'update', person)
      }
      if (name !== undefined || settings !== undefined) {
        await deps.door().updateInstance({
          id: notifierId,
          ...(name === undefined ? {} : { name }),
          values: settings ?? {},
          caller,
        })
      }
      if (enabled !== undefined && enabled !== (stored.enabled !== false)) {
        await deps.door().setInstanceEnabled({ id: notifierId, enabled, caller })
      }
      return { ok: true }
    },
    deleteOwnNotifier: async (input) => {
      const person = admitted(input.caller, 'delete', 'write')
      const { notifierId } = parsed(OwnNotifierRefSchema, input, 'delete', person)
      await requireOwn(notifierId, person, 'delete')
      await deps.door().deleteInstance({ id: notifierId, caller: person.caller })
      return { ok: true }
    },
    testOwnNotifier: async (input) => {
      const person = admitPerson(
        { ...deps, limits: { ...deps.limits, write: deps.limits.test } },
        OWN_NOTIFIERS,
        input.caller,
        'test',
        'write',
      )
      const { notifierId } = parsed(OwnNotifierRefSchema, input, 'test', person)
      const { kind } = await requireOwn(notifierId, person, 'test')
      const door = deps.door()
      if (door.testInstance === undefined) return { outcome: 'untestable' }
      // Only what is stored: values in the call would make the hub try any address the caller types.
      return testResultOf(
        await door.testInstance({
          id: notifierId,
          values: {},
          ...(kind === undefined ? {} : { kind }),
          caller: person.caller,
        }),
      )
    },
  }
}
