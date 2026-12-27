/**
 * The bounds on what one person may ask of the hub's model (planning#1520).
 *
 * All in memory, on the hub: a minute window of runs per person, the runs a person has in flight,
 * a cap on people's runs in flight together (so people never starve the hub's own work on a
 * single-threaded local model), and the tokens a person used today (UTC).
 *
 * The daily count survives a restart by being SEEDED from the day's usage rows. A seed that
 * fails is not zero: `seedDay` throws, the run answers `error`, and the next call tries again.
 */
import type { LlmErrorCode } from '@dominevo/types'
import type { PeopleUsageReader } from '../usage/usage-port.js'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * 60 * 1000

/** People's runs in flight together, whoever they are. */
export const PEOPLE_MAX_IN_FLIGHT = 2

/** Tokens charged for a whole answer whose service reported none: about four characters a token. */
export function estimateTokens(chars: number): number {
  return Math.max(1, Math.ceil(chars / 4))
}

export interface SpentTokens {
  readonly inputTokens: number
  readonly outputTokens: number
}

/** A call that never became an answer: nobody accepted it, or the service turned it away. */
export const NOTHING_SPENT: SpentTokens = { inputTokens: 0, outputTokens: 0 }

/**
 * What a call costs that reached the model and ended with nobody reporting its tokens: stopped, cut
 * or failed. A model that thinks spends tokens nobody here sees, so what was seen says nothing: it
 * costs the most the call allowed. Otherwise stopping each run in time would make the day endless.
 */
export function mostSpent(sentChars: number, maxTokens: number): SpentTokens {
  return { inputTokens: estimateTokens(sentChars), outputTokens: maxTokens }
}

/** Failures that say no answer was begun: a stated refusal of the call, or nobody there. */
const TURNED_AWAY: ReadonlySet<LlmErrorCode> = new Set<LlmErrorCode>([
  'auth',
  'bad-request',
  'budget-exceeded',
  'no-profile',
  'rate-limited',
  'unavailable',
])

/** A service that says "unavailable" at once has not worked. This long after it took the call, it has. */
const WORKED_AFTER_MS = 5_000
/** The same where nobody can tell when the call connected: longer than any dial lasts (10 s). */
const WORKED_AFTER_DIAL_MS = 15_000

/** How far a call that failed had got. */
export interface CallProgress {
  /** `null` = the way it was sent does not say. */
  readonly connected: boolean | null
  /** Since it connected, or since it was sent when `connected` is `null`. */
  readonly waitedMs: number
}

/**
 * Whether a call that produced nothing was turned away before the model worked on it, and so costs
 * nothing. One that broke off after its first word did reach the model. An outage said late is a
 * gateway that gave up on a model at work: free, it would let a slow prompt repeat all day.
 */
export function turnedAway(code: LlmErrorCode, { connected, waitedMs }: CallProgress): boolean {
  if (!TURNED_AWAY.has(code)) return false
  if (code !== 'unavailable' || connected === false) return true
  return waitedMs < (connected === null ? WORKED_AFTER_DIAL_MS : WORKED_AFTER_MS)
}

export type BoundRefusal =
  | { readonly kind: 'rate'; readonly retryAfterMs: number }
  | { readonly kind: 'busy' }
  | { readonly kind: 'daily'; readonly retryAfterMs: number }

export interface PersonBounds {
  readonly runsPerMinute: number
  readonly concurrentPerPerson: number
  readonly dailyTokensPerPerson: number
}

export interface BoundsSlot {
  /** Give the slot back. Idempotent. */
  release(): void
}

export interface AssistBoundsDeps {
  readonly usage: PeopleUsageReader
  readonly now?: () => number
}

function utcDayStart(ts: number): number {
  return Math.floor(ts / DAY_MS) * DAY_MS
}

export class AssistBounds {
  private readonly now: () => number
  private readonly recentRuns = new Map<string, number[]>()
  private readonly inFlight = new Map<string, number>()
  private totalInFlight = 0
  /** The UTC day the token counts are for; `null` = not seeded yet. */
  private seededDay: number | null = null
  private tokensToday = new Map<string, number>()
  private seeding: Promise<void> | null = null

  constructor(private readonly deps: AssistBoundsDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Make the day's token counts known. Throws when the usage rows cannot be read. */
  async seedDay(): Promise<void> {
    const day = utcDayStart(this.now())
    if (this.seededDay === day) return
    if (this.seeding === null) {
      this.seeding = this.deps.usage
        .tokensByPerson(day)
        .then((totals) => {
          this.tokensToday = new Map(totals)
          this.seededDay = day
        })
        .finally(() => {
          this.seeding = null
        })
    }
    await this.seeding
  }

  /**
   * Admit one run or say which bound refused it, in this order: the minute window, the runs in
   * flight, the day's tokens. Synchronous, so two calls of one person cannot both pass a bound
   * that has room for one. Call `seedDay()` first.
   */
  admit(userId: string, bounds: PersonBounds): BoundsSlot | BoundRefusal {
    const now = this.now()
    const recent = (this.recentRuns.get(userId) ?? []).filter((at) => now - at < MINUTE_MS)
    this.recentRuns.set(userId, recent)
    const oldest = recent[0]
    if (recent.length >= bounds.runsPerMinute && oldest !== undefined) {
      return { kind: 'rate', retryAfterMs: Math.max(1, oldest + MINUTE_MS - now) }
    }
    const mine = this.inFlight.get(userId) ?? 0
    if (mine >= bounds.concurrentPerPerson || this.totalInFlight >= PEOPLE_MAX_IN_FLIGHT) {
      return { kind: 'busy' }
    }
    const day = utcDayStart(now)
    // A day that turned since the seed: the caller seeds again before the next admit.
    const used = this.seededDay === day ? (this.tokensToday.get(userId) ?? 0) : 0
    if (used >= bounds.dailyTokensPerPerson) {
      return { kind: 'daily', retryAfterMs: Math.max(1, day + DAY_MS - now) }
    }
    recent.push(now)
    this.inFlight.set(userId, mine + 1)
    this.totalInFlight += 1
    let released = false
    return {
      release: () => {
        if (released) return
        released = true
        const left = (this.inFlight.get(userId) ?? 1) - 1
        if (left <= 0) this.inFlight.delete(userId)
        else this.inFlight.set(userId, left)
        this.totalInFlight = Math.max(0, this.totalInFlight - 1)
      },
    }
  }

  /**
   * How long a run in flight must wait for the day to turn, with what it `spent` and is not counted
   * yet; `null` = the day has room for another call of it.
   */
  dayIsOver(userId: string, bounds: PersonBounds, spent: number): number | null {
    const now = this.now()
    const day = utcDayStart(now)
    const used = this.seededDay === day ? (this.tokensToday.get(userId) ?? 0) : 0
    return used + spent >= bounds.dailyTokensPerPerson ? Math.max(1, day + DAY_MS - now) : null
  }

  /** Count the tokens a run used against the person's day. */
  charge(userId: string, tokens: number): void {
    if (this.seededDay !== utcDayStart(this.now())) return
    this.tokensToday.set(userId, (this.tokensToday.get(userId) ?? 0) + tokens)
  }
}

export function isBoundRefusal(value: BoundsSlot | BoundRefusal): value is BoundRefusal {
  return 'kind' in value
}
