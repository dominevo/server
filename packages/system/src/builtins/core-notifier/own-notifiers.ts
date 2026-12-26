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
 *  - whose: one refusal for a notifier of somebody else and for none at all;
 *  - where to: a person who is not an administrator never aims the hub at an address. What is theirs
 *    is what the kind declares (`person-notifier-policy.ts`, the one place for the rule); the rest is
 *    refused on a write and named, not shown, on a read. What the remote side or the door said
 *    reaches the log only.
 */
import { isDeepStrictEqual } from 'node:util'
import {
  type CapCaller,
  CreateOwnNotifierInputSchema,
  type IIntegrationInstancesProvider,
  type INotificationGroupsProvider,
  type IntegrationInstance,
  type IScopedLogger,
  isSecretFieldView,
  type OwnNotifier,
  OwnNotifierRefSchema,
  type OwnNotifierSettings,
  type OwnNotifierTestResult,
  OWN_NOTIFIERS_MAX,
  personKeysOfNotifier,
  personMayCreateNotifier,
  type PersonNotifierPolicy,
  TARGET_MAX_CONCURRENT_KEY,
  TARGET_OWNER_KEY,
  targetOwnerOf,
  UpdateOwnNotifierInputSchema,
  userError,
} from '@dominevo/types'
import type { z } from 'zod'
import { redactLogText } from '../../logging/log-redactor.js'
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

/** The longest text of the remote side or the door that is kept. */
const REMOTE_TEXT_MAX = 200

export type OwnNotifierErrorCode =
  | 'not-allowed'
  | 'admin-kind'
  | 'not-saved'
  | 'setting-refused'
  | 'limit-reached'
  | 'rate-limited'

function notifierError(code: OwnNotifierErrorCode, retryAfterSec = 0, setting = ''): Error {
  switch (code) {
    case 'not-allowed':
      return userError('own-notifier.not-allowed', undefined, 'This is not one of your notifiers')
    case 'admin-kind':
      return userError(
        'own-notifier.admin-kind',
        undefined,
        'Only an administrator can add a notifier of this kind',
      )
    case 'not-saved':
      return userError(
        'own-notifier.not-saved',
        undefined,
        'The notifier could not be saved. Check its settings, or ask an administrator',
      )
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

/** A kind as its addon describes it: its form's fields, those that pick another instance apart. */
interface KindForm {
  readonly plain: ReadonlySet<string>
  readonly links: ReadonlySet<string>
  readonly defaults: ReadonlyMap<string, unknown>
  readonly policy: PersonNotifierPolicy | undefined
}

type StoredSettings = Readonly<Record<string, unknown>>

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

/** What the hub keeps on a row for itself: neither shown to a person nor a sign of where it is aimed. */
const BOOKKEEPING: ReadonlySet<string> = new Set([
  TARGET_OWNER_KEY,
  TARGET_MAX_CONCURRENT_KEY,
  // The door mirrors the row's name in its values.
  'name',
])

/** The keys a row holds a value of its own for: not empty, and not what the form fills in by itself. */
function setKeysOf(form: KindForm | null, stored: StoredSettings): readonly string[] {
  return Object.entries(stored).flatMap(([key, value]) =>
    BOOKKEEPING.has(key) ||
    isEmpty(value) ||
    (form !== null && form.defaults.has(key) && isDeepStrictEqual(value, form.defaults.get(key)))
      ? []
      : [key],
  )
}

/** The keys this person may change on a notifier that holds `stored` (`{}`: one they are adding). */
function editableKeys(
  form: KindForm | null,
  stored: StoredSettings,
  person: Person,
): ReadonlySet<string> {
  if (form === null) return new Set()
  if (person.isAdministrator) return new Set([...form.plain, ...form.links])
  const theirs = personKeysOfNotifier(form.policy, setKeysOf(form, stored))
  return new Set([...form.plain].filter((key) => theirs.has(key)))
}

/** A secret as it is shown to a person: set or not, without the name it is stored under. */
function shownValue(value: unknown): unknown {
  return isSecretFieldView(value) ? { ...value, $secret: null } : value
}

/** A secret sent back exactly as `shownValue` shows it: nothing was typed. */
function isUntouchedSecret(value: unknown): boolean {
  return isSecretFieldView(value) && value.$secret === null
}

/** What the remote side said, for a log line or an administrator: no credential, no path of a URL. */
function scrubbed(text: string): string {
  return redactLogText(text)
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s/?#]+)[/?#]\S*/gi, '$1/…')
    .slice(0, REMOTE_TEXT_MAX)
}

function reasonOf(error: string): NonNullable<OwnNotifierTestResult['reason']> {
  if (/timed? ?out|ETIMEDOUT/i.test(error)) return 'timed-out'
  return /\bHTTP 4\d\d\b/.test(error) ? 'refused' : 'not-delivered'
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

  async function formOf(kind: string): Promise<KindForm | null> {
    const door = deps.door()
    const { kinds = [] } = await door.describe()
    const described = kinds.find((known) => known.id === kind)
    if (described === undefined) return null
    const form = await door.instanceFormSchema({ id: null, kind })
    const fields = (form?.sections ?? []).flatMap((section) => section.fields)
    const keysOf = (links: boolean): ReadonlySet<string> =>
      new Set(
        fields.flatMap((field) =>
          field.type !== 'info' && (field.type === 'instance-select') === links ? [field.key] : [],
        ),
      )
    return {
      plain: keysOf(false),
      links: keysOf(true),
      defaults: new Map(
        fields.flatMap((field) =>
          'default' in field && field.default !== undefined ? [[field.key, field.default]] : [],
        ),
      ),
      policy: described.person,
    }
  }

  /** The settings to save: every one is the caller's to set, or nothing is saved. */
  function requireSettings(
    settings: OwnNotifierSettings,
    form: KindForm | null,
    stored: StoredSettings,
    action: string,
    person: Person,
  ): OwnNotifierSettings {
    if (form === null) return refuseSetting('kind', action, person)
    const editable = editableKeys(form, stored, person)
    const refs = new Set(secretRefsIn(stored))
    for (const [key, value] of Object.entries(settings)) {
      if (
        key === TARGET_OWNER_KEY ||
        !editable.has(key) ||
        secretRefsIn(value).some((ref) => !refs.has(ref))
      ) {
        refuseSetting(key, action, person)
      }
    }
    return Object.fromEntries(
      Object.entries(settings).filter(([, value]) => !isUntouchedSecret(value)),
    )
  }

  /** The door's own words may name an address the person is not shown: they go to the log. */
  async function saved<T>(action: string, person: Person, write: () => Promise<T>): Promise<T> {
    try {
      return await write()
    } catch (error: unknown) {
      if (person.isAdministrator) throw error
      logger.warn(`own notifier ${action} failed`, {
        meta: {
          by: person.caller.userId,
          error: scrubbed(error instanceof Error ? error.message : String(error)),
        },
      })
      throw notifierError('not-saved')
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

  function ownNotifierOf(
    row: IntegrationInstance,
    form: KindForm | null,
    person: Person,
  ): OwnNotifier[] {
    if (row.kind === undefined) return []
    const { [TARGET_OWNER_KEY]: _owner, ...stored } = row.formValues
    const { id, name, kind } = row
    const base = { id, name, kind, enabled: row.enabled !== false }
    const editable = editableKeys(form, stored, person)
    if (person.isAdministrator) {
      return [{ ...base, settings: stored, hidden: [], editable: [...editable] }]
    }
    return [
      {
        ...base,
        settings: Object.fromEntries(
          Object.entries(stored).flatMap(([key, value]) =>
            editable.has(key) ? [[key, shownValue(value)]] : [],
          ),
        ),
        hidden: setKeysOf(form, stored).filter((key) => !editable.has(key)),
        editable: [...editable],
      },
    ]
  }

  function failedTest(notifierId: string, remote: string, person: Person): OwnNotifierTestResult {
    const reason = reasonOf(remote)
    const error = scrubbed(remote)
    logger.warn('own notifier test failed', {
      meta: { notifierId, by: person.caller.userId, reason, error },
    })
    return { outcome: 'failed', reason, ...(person.isAdministrator ? { error } : {}) }
  }

  return {
    listOwnNotifiers: async (input) => {
      const person = admitted(input.caller, 'list', 'read')
      const rows = await ownRows(person)
      const kinds = [...new Set(rows.flatMap((row) => row.kind ?? []))]
      const forms = new Map(
        await Promise.all(kinds.map(async (kind) => [kind, await formOf(kind)] as const)),
      )
      return {
        notifiers: rows.flatMap((row) =>
          ownNotifierOf(row, forms.get(row.kind ?? '') ?? null, person),
        ),
      }
    },
    createOwnNotifier: async (input) => {
      const person = admitted(input.caller, 'create', 'write')
      const { caller } = person
      const wanted = parsed(CreateOwnNotifierInputSchema, input, 'create', person)
      const form = await formOf(wanted.kind)
      if (form !== null && !person.isAdministrator && !personMayCreateNotifier(form.policy)) {
        logger.warn('own notifier create refused: a kind only an administrator adds', {
          meta: { by: caller.userId, kind: wanted.kind },
        })
        throw notifierError('admin-kind')
      }
      const values = requireSettings(wanted.settings, form, {}, 'create', person)
      return perOwner(caller.userId, async () => {
        if ((await ownRows(person)).length >= OWN_NOTIFIERS_MAX) {
          logger.warn('own notifier create refused: limit reached', { meta: { by: caller.userId } })
          throw notifierError('limit-reached')
        }
        const { name, kind } = wanted
        return saved('create', person, async () => {
          const { id } = await deps.door().createInstance({ name, kind, values, caller })
          if (wanted.enabled === false) {
            await deps.door().setInstanceEnabled({ id, enabled: false, caller })
          }
          return { id }
        })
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
      const values =
        settings === undefined
          ? undefined
          : requireSettings(
              settings,
              await formOf(stored.kind ?? ''),
              stored.formValues,
              'update',
              person,
            )
      await saved('update', person, async () => {
        if (name !== undefined || values !== undefined) {
          await deps.door().updateInstance({
            id: notifierId,
            ...(name === undefined ? {} : { name }),
            values: values ?? {},
            caller,
          })
        }
        if (enabled !== undefined && enabled !== (stored.enabled !== false)) {
          await deps.door().setInstanceEnabled({ id: notifierId, enabled, caller })
        }
      })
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
      try {
        const answer = await door.testInstance({
          id: notifierId,
          values: {},
          ...(kind === undefined ? {} : { kind }),
          caller: person.caller,
        })
        if (answer.success) return { outcome: 'delivered' }
        if (answer.status === 'unsupported') return { outcome: 'untestable' }
        return failedTest(notifierId, answer.error ?? '', person)
      } catch (error: unknown) {
        return failedTest(
          notifierId,
          error instanceof Error ? error.message : String(error),
          person,
        )
      }
    },
  }
}
