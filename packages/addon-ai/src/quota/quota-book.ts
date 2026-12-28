/**
 * The quotas of accounts with outside services (planning#1665): what each one used, whether it may
 * be used now, and until when it rests. It knows an account by its id and nothing of what the
 * service does, so whatever spends an account's requests can keep its count here.
 *
 * A use is written down BEFORE it is made, for the most it can cost, and corrected when the answer
 * says what it did cost: two at once, or a hub that stops in the middle, never count too little.
 * The provider's own word wins over this count. A state that cannot be read is an error, never
 * "nothing used".
 */
import type {
  AccountQuota,
  AccountQuotaState,
  IScopedLogger,
  QuotaWindow,
  RecordKindHandle,
} from '@dominevo/types'
import { type AnswerHeaders, comeBackAt, observedIn } from './answer-headers.js'
import { NOTHING_USED, type StoredQuota, StoredQuotaSchema } from './quota-schema.js'
import { freeAgainAt, liveSlices, usedOf, windowKey, withUse } from './windows.js'

/** An account whose provider did not say until when it refuses is tried again after this long. */
export const TRY_AGAIN_MS = 5 * 60_000

export interface QuotaUse {
  readonly requests: number
  readonly tokens: number
}

export interface QuotaAsk {
  readonly accountId: string
  /** `null` = nothing was declared for the account: only the provider's own word counts. */
  readonly quota: AccountQuota | null
  /** What a scoped window counts by (a model id); `null` = no scoped window applies. */
  readonly scope: string | null
  /** The most this use can cost. */
  readonly atMost: QuotaUse
}

/** One use under way. Neither method throws: the answer is there, whatever becomes of its count. */
export interface QuotaHold {
  /** What it cost; `null` = not known, and the most it could cost stays counted. */
  settle(used: QuotaUse | null, headers: AnswerHeaders): Promise<void>
  /** The provider took no more requests: the account rests. */
  tooMany(headers: AnswerHeaders): Promise<void>
}

export class AccountQuotaError extends Error {
  constructor(
    readonly reason: 'not-declared' | 'used-up' | 'resting',
    readonly until: number | null,
  ) {
    super(
      reason === 'not-declared'
        ? 'this account is for its free quota only, and no free quota is declared for it'
        : 'the free quota of this account is used up for now',
    )
    this.name = 'AccountQuotaError'
  }
}

export interface QuotaBookDeps {
  readonly kind: RecordKindHandle<StoredQuota>
  readonly logger: IScopedLogger
  readonly now: () => number
}

interface Account {
  state: StoredQuota
  /** The writes of this account, one after the other. */
  writing: Promise<void>
  /** Forgotten while a use was under way: what that use still says is not written. */
  gone: boolean
}

export class QuotaBook {
  private readonly accounts = new Map<string, Promise<Account>>()

  constructor(private readonly deps: QuotaBookDeps) {}

  /** Counts a use that is about to be made. Throws `AccountQuotaError` when it may not be. */
  async begin(ask: QuotaAsk): Promise<QuotaHold> {
    const account = await this.accountOf(ask.accountId)
    const at = this.deps.now()
    const windows = windowsFor(ask.quota, ask.scope)
    if (ask.quota?.freeOnly === true) refuseBeyond(account.state, windows, ask, at)
    if (windows.length > 0) {
      account.state = counted(declaredOnly(account.state, ask.quota), windows, ask.atMost, at)
      try {
        await this.save(ask.accountId, account)
      } catch (err) {
        account.state = counted(account.state, windows, negative(ask.atMost), at)
        // What cannot be written down would be forgotten by a restart, and the limit with it.
        if (ask.quota?.freeOnly === true) throw err
        this.unwritten(ask.accountId, err)
      }
    }
    return {
      settle: (used, headers) => this.settle(ask, account, { at, windows, used, headers }),
      tooMany: (headers) => this.tooMany(ask, account, { at, windows, headers }),
    }
  }

  /** Whether `scope` may use the account now, and what an administrator is shown of it. */
  async stateOf(
    accountId: string,
    quota: AccountQuota | null,
    scope: string | null,
  ): Promise<AccountQuotaState> {
    const { state } = await this.accountOf(accountId)
    const now = this.deps.now()
    const rests = restsOf(state, quota, scope, now)
    const until = rests.flatMap((rest) => (rest === null ? [] : [rest]))
    return {
      windows: (quota?.windows ?? []).map((window) => {
        const slices = state.used[windowKey(window)] ?? []
        const used = usedOf(window, slices, now)
        return { used, resetsAt: used === 0 ? null : freeAgainAt(window, slices, now) }
      }),
      observed: state.observed.filter(({ resetsAt }) => resetsAt === null || resetsAt > now),
      resting: rests.length > 0,
      restingUntil: until.length === 0 ? null : Math.max(...until),
    }
  }

  /** The account is gone, and its count with it. */
  async forget(accountId: string): Promise<void> {
    // One that could not be read has nothing under way.
    const known = await this.accounts.get(accountId)?.catch(() => undefined)
    this.accounts.delete(accountId)
    if (known !== undefined) {
      known.gone = true
      await known.writing
    }
    await this.deps.kind.delete(accountId)
  }

  private accountOf(accountId: string): Promise<Account> {
    const known = this.accounts.get(accountId)
    if (known !== undefined) return known
    const read = this.deps.kind.get(accountId).then(
      (row): Account => ({
        state: row === null ? NOTHING_USED : StoredQuotaSchema.parse(row.data),
        writing: Promise.resolve(),
        gone: false,
      }),
    )
    this.accounts.set(accountId, read)
    // A read that failed is made again by the next one who asks.
    read.catch(() => this.accounts.delete(accountId))
    return read
  }

  private save(accountId: string, account: Account): Promise<void> {
    const written = account.writing.then(async () => {
      if (account.gone) return
      await this.deps.kind.put({ id: accountId, data: account.state })
    })
    account.writing = written.catch(() => undefined)
    return written
  }

  private async settle(
    ask: QuotaAsk,
    account: Account,
    end: {
      readonly at: number
      readonly windows: readonly QuotaWindow[]
      readonly used: QuotaUse | null
      readonly headers: AnswerHeaders
    },
  ): Promise<void> {
    const observed = observedIn(end.headers, this.deps.now())
    const corrected =
      end.used === null
        ? account.state
        : counted(account.state, end.windows, less(end.used, ask.atMost), end.at)
    // It answered: a rest from before this use is over. One that began meanwhile is not.
    const { rest } = corrected
    const over = rest !== null && rest.since < end.at
    account.state = {
      ...corrected,
      ...(observed.length > 0 ? { observed } : {}),
      rest: over ? null : rest,
    }
    // Figures of an account that goes on are not worth a write per answer: they are sent again.
    const nowUsedUp = observed.some(({ remaining }) => remaining === 0)
    if (end.windows.length === 0 && !over && !nowUsedUp) return
    await this.save(ask.accountId, account).catch((err: unknown) =>
      this.unwritten(ask.accountId, err),
    )
  }

  private async tooMany(
    ask: QuotaAsk,
    account: Account,
    end: {
      readonly at: number
      readonly windows: readonly QuotaWindow[]
      readonly headers: AnswerHeaders
    },
  ): Promise<void> {
    const now = this.deps.now()
    const observed = observedIn(end.headers, now)
    const state = counted(
      account.state,
      end.windows,
      { requests: 0, tokens: -ask.atMost.tokens },
      end.at,
    )
    const until = comeBackAt(end.headers, now) ?? declaredEnd(state, end.windows, now)
    account.state = {
      ...state,
      ...(observed.length > 0 ? { observed } : {}),
      rest: { since: now, until },
    }
    this.deps.logger.info('an account rests: its provider takes no more requests for now', {
      meta: { accountId: ask.accountId, until },
    })
    await this.save(ask.accountId, account).catch((err: unknown) =>
      this.unwritten(ask.accountId, err),
    )
  }

  private unwritten(accountId: string, err: unknown): void {
    this.deps.logger.warn('the count of an account was not written; it is held until a restart', {
      meta: { accountId, error: err instanceof Error ? err.name : 'unknown' },
    })
  }
}

/** The declared limits a use of `scope` counts against. */
export function windowsFor(
  quota: AccountQuota | null,
  scope: string | null,
): readonly QuotaWindow[] {
  return (quota?.windows ?? []).filter((one) => one.scope === undefined || one.scope === scope)
}

/** An account for its free quota only has a limit that counts this use. */
export function hasDeclaredLimit(quota: AccountQuota | null, scope: string | null): boolean {
  return quota?.freeOnly !== true || windowsFor(quota, scope).length > 0
}

function refuseBeyond(
  state: StoredQuota,
  windows: readonly QuotaWindow[],
  { quota, scope, atMost }: QuotaAsk,
  now: number,
): void {
  if (windows.length === 0) throw new AccountQuotaError('not-declared', null)
  const rests = restsOf(state, quota, scope, now)
  if (rests.length > 0) {
    const known = rests.flatMap((rest) => (rest === null ? [] : [rest]))
    throw new AccountQuotaError('resting', known.length === 0 ? null : Math.max(...known))
  }
  for (const window of windows) {
    const slices = state.used[windowKey(window)] ?? []
    if (usedOf(window, slices, now) + atMost[window.counts] > window.limit) {
      throw new AccountQuotaError('used-up', freeAgainAt(window, slices, now))
    }
  }
}

/** Until when each reason to rest holds (`null` = nobody said); empty = the account is available. */
function restsOf(
  { rest, observed, used }: StoredQuota,
  quota: AccountQuota | null,
  scope: string | null,
  now: number,
): readonly (number | null)[] {
  const refused =
    rest !== null && now < (rest.until ?? rest.since + TRY_AGAIN_MS) ? [rest.until] : []
  const usedUpThere = observed.flatMap(({ remaining, resetsAt }) =>
    remaining === 0 && resetsAt !== null && resetsAt > now ? [resetsAt] : [],
  )
  const usedUpHere =
    quota?.freeOnly !== true
      ? []
      : windowsFor(quota, scope).flatMap((window) => {
          const slices = used[windowKey(window)] ?? []
          return usedOf(window, slices, now) >= window.limit
            ? [freeAgainAt(window, slices, now)]
            : []
        })
  return [...refused, ...usedUpThere, ...usedUpHere]
}

/** When the declared limits that are used up are free again; `null` = none is. */
function declaredEnd(
  state: StoredQuota,
  windows: readonly QuotaWindow[],
  now: number,
): number | null {
  const ends = windows.flatMap((window) => {
    const slices = state.used[windowKey(window)] ?? []
    return usedOf(window, slices, now) >= window.limit ? [freeAgainAt(window, slices, now)] : []
  })
  return ends.length === 0 ? null : Math.max(...ends)
}

function counted(
  state: StoredQuota,
  windows: readonly QuotaWindow[],
  use: QuotaUse,
  at: number,
): StoredQuota {
  const used = Object.fromEntries(
    windows.map((window) => {
      const key = windowKey(window)
      const slices = withUse(window, state.used[key] ?? [], { at, amount: use[window.counts] })
      return [key, [...liveSlices(window, slices, at)]]
    }),
  )
  return { ...state, used: { ...state.used, ...used } }
}

/** Without the counts of limits that are not declared any more. */
function declaredOnly(state: StoredQuota, quota: AccountQuota | null): StoredQuota {
  const keys = new Set((quota?.windows ?? []).map(windowKey))
  return {
    ...state,
    used: Object.fromEntries(Object.entries(state.used).filter(([key]) => keys.has(key))),
  }
}

function less(a: QuotaUse, b: QuotaUse): QuotaUse {
  return { requests: a.requests - b.requests, tokens: a.tokens - b.tokens }
}
function negative(use: QuotaUse): QuotaUse {
  return less({ requests: 0, tokens: 0 }, use)
}
