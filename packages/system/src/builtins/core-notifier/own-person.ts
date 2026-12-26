/**
 * What every method about a person's OWN things shares (planning#1600): who calls, how often they
 * may, how strictly the input is read, and the registered door behind it. Used by the own groups and
 * the own notifiers of `notification-groups`.
 */
import {
  type CapCaller,
  forbiddenError,
  type ICapabilityRegistry,
  type IIntegrationInstancesProvider,
  type IScopedLogger,
  integrationInstancesCapability,
} from '@dominevo/types'
import type { z } from 'zod'
import { GroupSendLimiter } from './group-send-limiter.js'

/** How often one person may call the methods of their own, reads and writes apart. */
export interface OwnCallLimits {
  readonly read: Pick<GroupSendLimiter, 'admit'>
  readonly write: Pick<GroupSendLimiter, 'admit'>
}

/** A form saved again and again fits; a loop does not. In memory, one bucket per person. */
export function ownCallLimits(): OwnCallLimits {
  return {
    read: new GroupSendLimiter({ burst: 60, refillMs: 1_000 }),
    write: new GroupSendLimiter({ burst: 20, refillMs: 3_000 }),
  }
}

/** The things a family of methods is about, for its log lines and its refusals. */
export interface OwnThings {
  /** `own group` */
  readonly one: string
  /** `notification groups` */
  readonly many: string
  readonly error: (code: 'rate-limited', retryAfterSec: number) => Error
}

/** The person behind a call: what they are allowed as an administrator does not travel in `caller`. */
export interface Person {
  readonly caller: CapCaller
  readonly isAdministrator: boolean
}

/** Who calls, from the caller the hub stamped: a person who signed in themselves, or a refusal. */
export function personOf(
  things: OwnThings,
  caller: CapCaller | undefined,
  action: string,
  logger: IScopedLogger,
): Person {
  const refuse = (reason: string): never => {
    logger.warn(`${things.one} ${action} refused: ${reason}`, {
      meta: { by: caller?.userId ?? null },
    })
    throw forbiddenError(reason)
  }
  if (caller === undefined || caller.userId === '') return refuse('sign in first')
  if (caller.deviceBinding !== undefined) {
    return refuse(`a device credential has no ${things.many} of its own`)
  }
  if (caller.shareView === true || caller.viaToken === true) {
    return refuse(`only a signed-in person has ${things.many} of their own`)
  }
  // The hub stamps an administrator who signed in, and gives everybody else who did a feature list. A token has neither.
  if (caller.isAdmin ? caller.interactive !== true : caller.features === undefined) {
    return refuse(`only a signed-in person has ${things.many} of their own`)
  }
  return {
    caller: { userId: caller.userId, isAdmin: false },
    isAdministrator: caller.isAdmin,
  }
}

export interface AdmissionDeps {
  readonly limits: OwnCallLimits
  readonly now?: () => number
  readonly logger: IScopedLogger
}

/** {@link personOf}, and whether they may call again so soon: before anything is read or parsed. */
export function admitPerson(
  deps: AdmissionDeps,
  things: OwnThings,
  caller: CapCaller | undefined,
  action: string,
  bucket: keyof OwnCallLimits,
): Person {
  const person = personOf(things, caller, action, deps.logger)
  const { userId } = person.caller
  const verdict = deps.limits[bucket].admit(userId, (deps.now ?? Date.now)())
  if (verdict.allowed) return person
  deps.logger.warn(`${things.one} ${action} refused: rate limited`, {
    meta: { by: userId, retryAfterMs: verdict.retryAfterMs },
  })
  throw things.error('rate-limited', Math.ceil(verdict.retryAfterMs / 1000))
}

/** The longest setting name a refusal repeats back. */
const SETTING_NAME_MAX = 60

export function shownSetting(setting: string): string {
  return setting.slice(0, SETTING_NAME_MAX)
}

/** The input without the caller, parsed strictly: an unknown key is refused by its name. */
export function parseStrictly<T>(
  schema: z.ZodType<T>,
  input: object,
  refuse: (setting: string) => never,
): T {
  const { caller: _caller, ...sent } = { caller: undefined, ...input }
  const read = schema.safeParse(sent)
  if (read.success) return read.data
  const issue = read.error.issues[0]
  const setting =
    issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : (issue?.path ?? []).join('.')
  return refuse(setting === '' ? 'input' : setting)
}

/**
 * An addon's instances as the hub REGISTERED them, with the hub half of a create, a change and a
 * delete (the registry row, the link guard, the events). The in-process api does not answer those
 * calls, it sends them on to the mesh, so the registry is asked (as `core-blocks` does).
 */
export function registeredInstancesDoor(
  registry: Pick<ICapabilityRegistry, 'getProviderByAddon'> | undefined,
  addonId: string,
): IIntegrationInstancesProvider {
  const door = registry?.getProviderByAddon<IIntegrationInstancesProvider>(
    integrationInstancesCapability.name,
    addonId,
  )
  if (door === undefined || door === null) {
    throw new Error(`"${addonId}" is not ready yet: try again in a moment`)
  }
  return door
}
