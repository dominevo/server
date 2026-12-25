/**
 * Asks the addon a notification comes from who may be told about its subject (planning#1589).
 *
 * The addon is the one the hub itself recorded (the raise's caller stamp, the event's source),
 * never one a field names. The question is asked at every attempt of a send, so a limit set while
 * a row waited holds. For a row that states a subject, everything that is not an answer lets nobody
 * through: it is asked about again by the outbox, and ends unsent if no answer ever comes. A row
 * that states none is ended only when its addon is KNOWN to require one.
 */
import type { NotificationAudienceInput, NotificationAudienceOutput } from '@dominevo/types'
import {
  errMsg,
  NOTIFICATION_AUDIENCE_MAX_IDS,
  NOTIFICATION_AUDIENCE_MAX_USERS,
  NOTIFICATION_AUDIENCE_TIMEOUT_MS,
} from '@dominevo/types'
import type { NcOutboxEntry } from '../outbox.js'
import { audienceConcernsOf, isAudienceBound, type NcAudienceConcern } from './concerns.js'

export type NcAudienceVerdict =
  /** No addon behind the row limits who may see it. */
  | { readonly kind: 'open' }
  /** `everyone`: each person of the hub is allowed. */
  | {
      readonly kind: 'judged'
      readonly allowed: ReadonlySet<string>
      readonly everyone: boolean
    }
  /** Final: the row states no subject its addon could judge. */
  | { readonly kind: 'no-subject' }
  /** Nobody for now: ask again. */
  | { readonly kind: 'unanswered'; readonly error: string }

export interface NcAudienceGateDeps {
  /** `notification-audience.whoMaySee` of one addon. Absent: no addon can be asked. */
  readonly ask?: (
    addonId: string,
    input: NotificationAudienceInput,
  ) => Promise<NotificationAudienceOutput>
  /** Whether an installed addon names the cap in its manifest; `null` = that was never read. */
  readonly declares: (addonId: string) => Promise<boolean | null>
  /** Every person of the hub. Absent: nobody can be asked about. */
  readonly listUserIds?: () => Promise<readonly string[]>
  /** A row that states no subject goes out unchecked: nothing says whether its addon must be asked. */
  readonly onUnknownAddon?: (entry: NcOutboxEntry, addonId: string) => void
  readonly timeoutMs?: number
}

function slices<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  const out: (readonly T[])[] = []
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size))
  return out
}

export class NcAudienceGate {
  constructor(private readonly deps: NcAudienceGateDeps) {}

  /** Never throws. */
  async judge(entry: NcOutboxEntry): Promise<NcAudienceVerdict> {
    const concerns = audienceConcernsOf(entry)
    if (concerns.length === 0) return { kind: 'open' }
    try {
      return await this.within(this.judgeConcerns(concerns, entry))
    } catch (err) {
      return { kind: 'unanswered', error: errMsg(err) }
    }
  }

  private async judgeConcerns(
    concerns: readonly NcAudienceConcern[],
    entry: NcOutboxEntry,
  ): Promise<NcAudienceVerdict> {
    const idsByAddon = new Map<string, Set<string>>()
    for (const { addonId, ids } of concerns) {
      if (ids === undefined) {
        // The tester's own sample words are about nothing the addon holds.
        if (entry.payload.synthetic === true) continue
        const declares = await this.deps.declares(addonId)
        // Unknown is not a yes: holding would end the rows of every addon that limits nothing, and
        // one that does states its ids with every raise and event.
        if (declares === null) this.deps.onUnknownAddon?.(entry, addonId)
        if (declares === true) return { kind: 'no-subject' }
        continue
      }
      if (ids.length === 0) return { kind: 'no-subject' }
      const known = idsByAddon.get(addonId) ?? new Set<string>()
      for (const id of ids) known.add(id)
      idsByAddon.set(addonId, known)
    }
    if (idsByAddon.size === 0) return { kind: 'open' }
    const { listUserIds } = this.deps
    if (listUserIds === undefined) return { kind: 'unanswered', error: 'no list of people' }
    const users = [...new Set(await listUserIds())]
    // An empty list is a hub that has not answered yet: "everyone" of nobody must not be true.
    if (users.length === 0) return { kind: 'unanswered', error: 'the list of people is empty' }
    let allowed: readonly string[] = users
    for (const [addonId, ids] of idsByAddon) {
      const seen = await this.askAll(addonId, [...ids], users)
      allowed = allowed.filter((user) => seen.has(user))
    }
    return {
      kind: 'judged',
      allowed: new Set(allowed),
      everyone: allowed.length === users.length,
    }
  }

  /** One question; more than one only past the bounds of the cap's input. */
  private async askAll(
    addonId: string,
    ids: readonly string[],
    users: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const { ask } = this.deps
    if (ask === undefined) throw new Error('no addon can be asked')
    const seen = new Set<string>()
    for (const userIds of slices(users, NOTIFICATION_AUDIENCE_MAX_USERS)) {
      let left: readonly string[] = userIds
      for (const part of slices(ids, NOTIFICATION_AUDIENCE_MAX_IDS)) {
        if (left.length === 0) break
        const answer = new Set((await ask(addonId, { ids: [...part], userIds: [...left] })).userIds)
        left = left.filter((user) => answer.has(user))
      }
      for (const user of left) seen.add(user)
    }
    return seen
  }

  private within(judging: Promise<NcAudienceVerdict>): Promise<NcAudienceVerdict> {
    const ms = this.deps.timeoutMs ?? NOTIFICATION_AUDIENCE_TIMEOUT_MS
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
      judging.then(resolve, reject).finally(() => clearTimeout(timer))
    })
  }
}

/** The verdict of a gate that may not be wired: then only a row that states no subject is open. */
export async function judgeAudience(
  gate: Pick<NcAudienceGate, 'judge'> | undefined,
  entry: NcOutboxEntry,
): Promise<NcAudienceVerdict> {
  if (gate !== undefined) return gate.judge(entry)
  return isAudienceBound(entry)
    ? { kind: 'unanswered', error: 'no addon can be asked' }
    : { kind: 'open' }
}
