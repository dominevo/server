/**
 * Each person's own Google account, optional: the sign-in, the tokens (kept in the keychain through
 * the addon's hidden state, one entry per person), the subscriptions read about once an hour, and
 * the disconnect that also revokes at Google. A token is never logged and never leaves this file
 * except towards Google.
 *
 * Linking is never done by the return from Google alone. The ordinary sign-in ends on the result
 * page, where whoever signed in at Google is shown the home account it would be linked to and
 * confirms or refuses; until then the tokens are held in memory for a few minutes, and a refusal
 * or the end of that time revokes them at Google. The browser that returned is known by a one-use
 * cookie the return itself set. With the code sign-in the person types on Google's page the code
 * their app shows; the app shows the name of the linked account, and disconnecting revokes it.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type {
  IScopedLogger,
  OauthConfirmAnswer,
  OauthConfirmView,
  YoutubeSignInStart,
  YoutubeSignInState,
} from '@dominevo/types'
import { z } from 'zod'
import type { AgeLimit } from '../visibility.js'
import type { YoutubeApi } from './api.js'
import type { YoutubeCache } from './cache.js'
import {
  authorizeUrl,
  type GoogleClient,
  type GoogleOauth,
  type GoogleTokens,
  type OauthFailure,
} from './oauth.js'
import { nextPacificMidnight } from './quota.js'
import type { Asker, YoutubeReads, YoutubeSettings } from './reads.js'
import { cleanText } from './text.js'

/** The hidden-state key; the addon lists its two token paths in `secretStatePaths`. */
export const YOUTUBE_ACCOUNTS_KEY = 'youtubeAccounts'
export const YOUTUBE_ACCOUNT_SECRET_PATHS = [
  `${YOUTUBE_ACCOUNTS_KEY}[userId].refreshToken`,
  `${YOUTUBE_ACCOUNTS_KEY}[userId].accessToken`,
] as const

export const StoredAccountSchema = z.object({
  userId: z.string().min(1),
  refreshToken: z.string().meta({ secret: true }),
  accessToken: z.string().meta({ secret: true }),
  accessExpiresAt: z.number(),
  /** Google refused the refresh token: only a new sign-in clears it. */
  needsSignIn: z.boolean(),
  linkedAt: z.number(),
  /** The name of the Google account's channel, shown to the person; untrusted text, cleaned. */
  accountName: z.string().nullable().default(null),
})
export type StoredAccount = z.infer<typeof StoredAccountSchema>
export const StoredAccountsSchema = z.array(StoredAccountSchema)

/** The durable list of accounts (an addon `state()` over keychain-backed paths). */
export interface AccountsState {
  get(): Promise<StoredAccount[]>
  set(next: StoredAccount[]): Promise<void>
}

export const SubscriptionSchema = z.object({
  channelId: z.string(),
  title: z.string(),
  thumbnailUrl: z.string().nullable(),
})
export type Subscription = z.infer<typeof SubscriptionSchema>
const SubscriptionsSchema = z.array(SubscriptionSchema)

export const SUBSCRIPTIONS_FRESH_MS = 60 * 60 * 1000
/** Pages of 50 read per person and hour: a bound on what one account costs. */
export const SUBSCRIPTION_PAGES_MAX = 6
export const REDIRECT_ATTEMPT_MS = 10 * 60 * 1000
/** How long a return from Google waits for its confirmation before the tokens are revoked. */
export const CONFIRM_MS = 5 * 60 * 1000
/** A person starts at most one code sign-in in this time: each one asks Google for a new code. */
export const CODE_SIGN_IN_INTERVAL_MS = 30_000
const ACCESS_MARGIN_MS = 60_000
/** The integration id of this sign-in on the result page and in its confirming route. */
export const YOUTUBE_INTEGRATION = 'youtube'
export const YOUTUBE_CALLBACK_PATH = `/${YOUTUBE_INTEGRATION}/oauth/callback`
export const YOUTUBE_CONFIRM_PATH = `/${YOUTUBE_INTEGRATION}/oauth/confirm`

export type SubscriptionsRead =
  | { readonly ok: true; readonly channels: readonly Subscription[]; readonly readAt: number }
  | { readonly ok: false; readonly reason: 'no-account' | 'needs-sign-in' }
  | {
      readonly ok: false
      readonly reason: 'unreachable' | 'reads-finished' | 'share-finished' | 'api-not-enabled'
      readonly until: number | null
    }

interface Attempt {
  readonly id: string
  readonly userId: string
  readonly expiresAt: number
  readonly way:
    | { readonly mode: 'redirect'; readonly redirectUri: string }
    | { readonly mode: 'code'; readonly deviceCode: string }
  intervalMs: number
  lastAskedAt: number
  /** Google is being asked about this attempt right now. */
  asking: boolean
  state: YoutubeSignInState['state']
  accountName: string | null
}

type LinkableTokens = GoogleTokens & { readonly refreshToken: string }

/** What is revoked when a sign-in ends without linking anything. */
type Unlinked = Pick<PendingReturn, 'userId' | 'tokens'>

/** A return from Google that nobody confirmed yet. In memory only, never stored. */
interface PendingReturn {
  readonly attemptId: string
  readonly userId: string
  readonly tokens: LinkableTokens
  readonly accountName: string | null
  readonly expiresAt: number
}

/** Whether a person may have a Google account linked, asked at the moment of linking. */
type LinkVerdict = 'yes' | 'age-limit' | 'not-allowed' | 'unknown'

/**
 * How a return from Google ended. `confirm`: nothing is linked yet; `ticket` goes into the one-use
 * cookie of the answer and nowhere else. Never a token.
 */
export type CallbackOutcome =
  | { readonly status: 'confirm'; readonly ticket: string; readonly maxAgeSec: number }
  | {
      readonly status: 'error'
      readonly reason:
        | 'invalid_state'
        | 'access_denied'
        | 'exchange_failed'
        | 'no_refresh_token'
        | 'not_configured'
    }

export interface YoutubeAccountsDeps {
  readonly state: AccountsState
  readonly oauth: GoogleOauth
  readonly api: YoutubeApi
  readonly cache: YoutubeCache
  readonly settings: () => Promise<YoutubeSettings>
  /** The hub's public https origin Google accepts as a return address; `null` without one. */
  readonly publicOrigin: () => Promise<string | null>
  /** The counted call a read with a person's own sign-in goes through. */
  readonly reads: Pick<YoutubeReads, 'accountCall'>
  /** The name a person is known by on this hub; `null` when it cannot be told. */
  readonly personName: (userId: string) => Promise<string | null>
  readonly ageLimitOf: (userId: string) => Promise<AgeLimit>
  /** Whether the person's account still holds the right to Media, which YouTube is part of. */
  readonly mayUseMedia: (userId: string) => Promise<boolean>
  readonly addonId: string
  readonly now: () => number
  readonly logger: IScopedLogger
}

const clientOf = (settings: YoutubeSettings): GoogleClient | null =>
  settings.clientId === '' || settings.clientSecret === ''
    ? null
    : { clientId: settings.clientId, clientSecret: settings.clientSecret }

/** Google accepts only https return addresses on a public host name, never a raw IP. */
export function acceptableReturnOrigin(origin: string | null): string | null {
  if (origin === null) return null
  try {
    const url = new URL(origin)
    const host = url.hostname
    if (
      url.protocol !== 'https:' ||
      !host.includes('.') ||
      /^[\d.]+$/.test(host) ||
      host.includes(':')
    ) {
      return null
    }
    return url.origin
  } catch {
    return null
  }
}

export class YoutubeAccounts {
  private readonly attempts = new Map<string, Attempt>()
  /** `state` of a redirect → its attempt. An entry is taken out the moment it is looked at. */
  private readonly states = new Map<string, string>()
  /** Returns waiting for their confirmation, by the hash of their cookie. Taken out when answered. */
  private readonly returns = new Map<string, PendingReturn>()
  /** When each person last started a code sign-in. */
  private readonly codeStarts = new Map<string, number>()
  private readonly subscriptionFlights = new Map<string, Promise<SubscriptionsRead>>()
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly deps: YoutubeAccountsDeps) {}

  returnAddress(origin: string): string {
    return `${origin}/addon/${this.deps.addonId}${YOUTUBE_CALLBACK_PATH}`
  }

  /** Which way a sign-in would go on this hub, now. */
  async mode(): Promise<'redirect' | 'code' | 'unavailable'> {
    const settings = await this.deps.settings()
    if (clientOf(settings) === null) return 'unavailable'
    if (settings.clientKind === 'tv') return 'code'
    return acceptableReturnOrigin(await this.deps.publicOrigin()) === null
      ? 'unavailable'
      : 'redirect'
  }

  private change(patch: (accounts: StoredAccount[]) => StoredAccount[]): Promise<void> {
    const next = this.writing.then(async () => {
      await this.deps.state.set(patch(await this.deps.state.get()))
    })
    this.writing = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  async of(userId: string): Promise<StoredAccount | null> {
    return (await this.deps.state.get()).find((account) => account.userId === userId) ?? null
  }

  async count(): Promise<number> {
    return (await this.deps.state.get()).length
  }

  async people(): Promise<readonly string[]> {
    return (await this.deps.state.get()).map((account) => account.userId)
  }

  async stateOf(userId: string): Promise<'none' | 'connected' | 'needs-sign-in'> {
    const account = await this.of(userId)
    if (account === null) return 'none'
    return account.needsSignIn ? 'needs-sign-in' : 'connected'
  }

  async nameOf(userId: string): Promise<string | null> {
    return (await this.of(userId))?.accountName ?? null
  }

  private static ticketKey(ticket: string): string {
    return createHash('sha256').update(ticket).digest('hex')
  }

  /** Tokens that link nothing are not kept: Google is told to forget them. */
  private async discard(pending: Unlinked, why: string): Promise<void> {
    const revoked = await this.deps.oauth.revoke(pending.tokens.refreshToken)
    this.deps.logger.info('youtube sign-in: nothing was linked, what Google gave was revoked', {
      meta: { userId: pending.userId, why, revoked },
    })
  }

  /** End the returns whose time is over. Called before every step, and by the scheduled run. */
  async expireReturns(): Promise<void> {
    const now = this.deps.now()
    for (const [key, pending] of this.returns) {
      if (pending.expiresAt >= now) continue
      this.returns.delete(key)
      const attempt = this.attempts.get(pending.attemptId)
      if (attempt !== undefined && attempt.state === 'confirming') attempt.state = 'expired'
      await this.discard(pending, 'expired')
    }
  }

  private async dropAttemptsOf(userId: string): Promise<void> {
    for (const [id, attempt] of this.attempts) {
      if (attempt.userId === userId || attempt.expiresAt < this.deps.now()) this.attempts.delete(id)
    }
    for (const [state, id] of this.states) if (!this.attempts.has(id)) this.states.delete(state)
    for (const [key, pending] of this.returns) {
      if (this.attempts.has(pending.attemptId)) continue
      this.returns.delete(key)
      await this.discard(pending, 'superseded')
    }
  }

  async start(userId: string): Promise<YoutubeSignInStart> {
    const settings = await this.deps.settings()
    const client = clientOf(settings)
    if (client === null) return { mode: 'refused', reason: 'no-client' }
    await this.expireReturns()
    if (settings.clientKind === 'tv') {
      // Checked and taken with no await between: two starts at once cannot both pass.
      const last = this.codeStarts.get(userId)
      if (last !== undefined && this.deps.now() - last < CODE_SIGN_IN_INTERVAL_MS) {
        return { mode: 'refused', reason: 'too-soon' }
      }
      this.codeStarts.set(userId, this.deps.now())
    }
    // One attempt per person: a new one ends the one before.
    await this.dropAttemptsOf(userId)
    const id = randomUUID()
    const now = this.deps.now()
    if (settings.clientKind === 'web') {
      const origin = acceptableReturnOrigin(await this.deps.publicOrigin())
      if (origin === null) return { mode: 'refused', reason: 'no-public-address' }
      const state = randomBytes(24).toString('base64url')
      const redirectUri = this.returnAddress(origin)
      const expiresAt = now + REDIRECT_ATTEMPT_MS
      this.attempts.set(id, {
        id,
        userId,
        expiresAt,
        way: { mode: 'redirect', redirectUri },
        intervalMs: 0,
        lastAskedAt: 0,
        asking: false,
        state: 'waiting',
        accountName: null,
      })
      this.states.set(state, id)
      return {
        mode: 'redirect',
        attemptId: id,
        url: authorizeUrl(client.clientId, redirectUri, state),
        expiresAt,
      }
    }
    const code = await this.deps.oauth.deviceCode(client)
    if (!code.ok) {
      return {
        mode: 'refused',
        reason: code.failure === 'client-refused' ? 'client-refused' : 'unreachable',
      }
    }
    const expiresAt = now + code.value.expiresInSec * 1000
    this.attempts.set(id, {
      id,
      userId,
      expiresAt,
      way: { mode: 'code', deviceCode: code.value.deviceCode },
      intervalMs: code.value.intervalSec * 1000,
      lastAskedAt: now,
      asking: false,
      state: 'waiting',
      accountName: null,
    })
    return {
      mode: 'code',
      attemptId: id,
      verificationUrl: code.value.verificationUrl,
      userCode: code.value.userCode,
      expiresAt,
      pollSec: code.value.intervalSec,
    }
  }

  /** The name of the channel of the account that signed in: one counted read. `null` when not told. */
  private async accountNameOf(accessToken: string, userId: string): Promise<string | null> {
    const { read } = await this.deps.reads.accountCall(
      { kind: 'person', userId },
      'channels.list (own)',
      () => this.deps.api.ownChannel({ kind: 'account', accessToken }),
    )
    if (!read.ok || read.value === null) return null
    const name = cleanText(read.value.snippet.title, 100)
    return name === '' ? null : name
  }

  /** What cannot be read is `unknown`, which links nothing. */
  private async verdictOf(userId: string): Promise<LinkVerdict> {
    try {
      if ((await this.deps.ageLimitOf(userId)).maxAge !== null) return 'age-limit'
      return (await this.deps.mayUseMedia(userId)) ? 'yes' : 'not-allowed'
    } catch (error) {
      this.deps.logger.warn('youtube sign-in: the person’s rights cannot be read', {
        meta: { userId, error: error instanceof Error ? error.message : String(error) },
      })
      return 'unknown'
    }
  }

  /**
   * Store the sign-in for the person. What was kept of an account linked before (its
   * subscriptions) is dropped FIRST, so nothing of the former account is shown under the new one.
   * The former sign-in is not revoked here: at Google a revocation ends the whole grant of an
   * account to this client, so it would end the new sign-in too when the same account is linked again.
   *
   * Links only while `attempt` is still the one held and still `from`, asked in the same step as the
   * write; `false` when it is not, and nothing is stored.
   */
  private async link(
    attempt: Attempt,
    from: Attempt['state'],
    tokens: LinkableTokens,
    accountName: string | null,
  ): Promise<boolean> {
    const { userId } = attempt
    let linked = false
    const now = this.deps.now()
    const former = await this.of(userId)
    await this.deps.cache.remove([`subs:${userId}`])
    await this.change((accounts) => {
      if (this.attempts.get(attempt.id) !== attempt || attempt.state !== from) return accounts
      linked = true
      return [
        ...accounts.filter((account) => account.userId !== userId),
        {
          userId,
          refreshToken: tokens.refreshToken,
          accessToken: tokens.accessToken,
          accessExpiresAt: now + tokens.expiresInSec * 1000,
          needsSignIn: false,
          linkedAt: now,
          accountName,
        },
      ]
    })
    if (linked) {
      this.deps.logger.info('youtube account linked', {
        meta: { userId, replaced: former !== null },
      })
    }
    return linked
  }

  /**
   * Where the person's attempt is. Only the person who started it is answered. With the code way
   * Google is asked here, no more often than it allows; once linked, the answer names the Google
   * account so the person sees which one it is.
   */
  async poll(userId: string, attemptId: string): Promise<YoutubeSignInState> {
    await this.expireReturns()
    const attempt = this.attempts.get(attemptId)
    if (attempt === undefined || attempt.userId !== userId) {
      return { state: 'unknown', accountName: null }
    }
    const now = this.deps.now()
    if (attempt.state !== 'waiting') return YoutubeAccounts.answerOf(attempt)
    if (now > attempt.expiresAt) {
      attempt.state = 'expired'
      return YoutubeAccounts.answerOf(attempt)
    }
    if (
      attempt.way.mode !== 'code' ||
      attempt.asking ||
      now - attempt.lastAskedAt < attempt.intervalMs
    ) {
      return YoutubeAccounts.answerOf(attempt)
    }
    // Checked and taken with no await between: a second poll sees it.
    attempt.lastAskedAt = now
    attempt.asking = true
    try {
      return await this.askGoogle(attempt, attempt.way.deviceCode)
    } finally {
      attempt.asking = false
    }
  }

  private static answerOf(attempt: Attempt): YoutubeSignInState {
    return {
      state: attempt.state,
      accountName: attempt.state === 'connected' ? attempt.accountName : null,
    }
  }

  private async askGoogle(attempt: Attempt, deviceCode: string): Promise<YoutubeSignInState> {
    const client = clientOf(await this.deps.settings())
    if (client === null) return { state: 'failed', accountName: null }
    const answer = await this.deps.oauth.pollDevice(client, deviceCode)
    if (answer.ok) {
      const { refreshToken } = answer.value
      if (refreshToken === null) {
        attempt.state = 'failed'
        return YoutubeAccounts.answerOf(attempt)
      }
      const tokens: LinkableTokens = { ...answer.value, refreshToken }
      attempt.accountName = await this.accountNameOf(tokens.accessToken, attempt.userId)
      const verdict = await this.verdictOf(attempt.userId)
      if (verdict !== 'yes') {
        attempt.state = verdict === 'age-limit' ? 'age-limit' : 'failed'
        await this.discard({ userId: attempt.userId, tokens }, verdict)
        return YoutubeAccounts.answerOf(attempt)
      }
      if (!(await this.link(attempt, 'waiting', tokens, attempt.accountName))) {
        await this.discard({ userId: attempt.userId, tokens }, 'superseded')
        return { state: 'unknown', accountName: null }
      }
      attempt.state = 'connected'
      return YoutubeAccounts.answerOf(attempt)
    }
    const ends: Partial<Record<OauthFailure, YoutubeSignInState['state']>> = {
      denied: 'denied',
      expired: 'expired',
      'client-refused': 'failed',
      'sign-in-refused': 'expired',
    }
    if (answer.failure === 'slow-down') attempt.intervalMs += 5000
    attempt.state = ends[answer.failure] ?? 'waiting'
    return YoutubeAccounts.answerOf(attempt)
  }

  /**
   * The return of the ordinary sign-in. `state` is looked up once and forgotten before anything
   * else happens, so a second arrival with it is refused even while the first is still being
   * exchanged. Nothing is linked here: the tokens wait, in memory, for the confirmation.
   */
  async callback(query: Readonly<Record<string, string>>): Promise<CallbackOutcome> {
    const state = query['state'] ?? ''
    const attemptId = this.states.get(state)
    this.states.delete(state)
    await this.expireReturns()
    const attempt = attemptId === undefined ? undefined : this.attempts.get(attemptId)
    if (attempt === undefined || attempt.way.mode !== 'redirect' || attempt.state !== 'waiting') {
      return { status: 'error', reason: 'invalid_state' }
    }
    if (this.deps.now() > attempt.expiresAt) {
      attempt.state = 'expired'
      return { status: 'error', reason: 'invalid_state' }
    }
    const code = query['code'] ?? ''
    if (code === '') {
      attempt.state = query['error'] === 'access_denied' ? 'denied' : 'failed'
      return {
        status: 'error',
        reason: attempt.state === 'denied' ? 'access_denied' : 'exchange_failed',
      }
    }
    const client = clientOf(await this.deps.settings())
    if (client === null) {
      attempt.state = 'failed'
      return { status: 'error', reason: 'not_configured' }
    }
    const answer = await this.deps.oauth.exchange(client, code, attempt.way.redirectUri)
    if (!answer.ok) {
      attempt.state = 'failed'
      this.deps.logger.warn('youtube sign-in: the exchange failed', {
        meta: { userId: attempt.userId, failure: answer.failure },
      })
      return { status: 'error', reason: 'exchange_failed' }
    }
    const { refreshToken } = answer.value
    if (refreshToken === null) {
      attempt.state = 'failed'
      await this.deps.oauth.revoke(answer.value.accessToken)
      return { status: 'error', reason: 'no_refresh_token' }
    }
    const accountName = await this.accountNameOf(answer.value.accessToken, attempt.userId)
    const pending: PendingReturn = {
      attemptId: attempt.id,
      userId: attempt.userId,
      tokens: { ...answer.value, refreshToken },
      accountName,
      expiresAt: this.deps.now() + CONFIRM_MS,
    }
    // The attempt was ended meanwhile (a newer one, a disconnect): nothing of it is kept.
    if (this.attempts.get(attempt.id) !== attempt || attempt.state !== 'waiting') {
      await this.discard(pending, 'superseded')
      return { status: 'error', reason: 'invalid_state' }
    }
    const ticket = randomBytes(32).toString('base64url')
    this.returns.set(YoutubeAccounts.ticketKey(ticket), pending)
    attempt.state = 'confirming'
    const timer = setTimeout(() => {
      void this.expireReturns().catch(() => undefined)
    }, CONFIRM_MS + 1000)
    timer.unref()
    return { status: 'confirm', ticket, maxAgeSec: CONFIRM_MS / 1000 }
  }

  /**
   * What the confirming page shows to the browser that returned: the home account the sign-in
   * would be linked to, and the Google account that signed in. `null` for a cookie that names no
   * waiting return, or when the home account cannot be named: then there is nothing to confirm.
   */
  async confirmView(ticket: string): Promise<OauthConfirmView | null> {
    await this.expireReturns()
    const pending = this.returns.get(YoutubeAccounts.ticketKey(ticket))
    if (pending === undefined) return null
    const person = await this.deps.personName(pending.userId).catch(() => null)
    if (person === null || person === '') return null
    return { person: cleanText(person, 128), account: pending.accountName }
  }

  /**
   * The answer of whoever signed in at Google. The waiting return is taken out before anything
   * else, so it is answered once. Only `accept` links; a refusal revokes the sign-in at Google.
   */
  async confirm(ticket: string, accept: boolean): Promise<OauthConfirmAnswer> {
    await this.expireReturns()
    const key = YoutubeAccounts.ticketKey(ticket)
    const pending = this.returns.get(key)
    this.returns.delete(key)
    if (pending === undefined) return { status: 'error', reason: 'invalid_state' }
    const attempt = this.attempts.get(pending.attemptId)
    if (attempt === undefined || attempt.state !== 'confirming') {
      await this.discard(pending, 'superseded')
      return { status: 'error', reason: 'invalid_state' }
    }
    if (!accept) {
      attempt.state = 'denied'
      await this.discard(pending, 'refused')
      return { status: 'error', reason: 'access_denied' }
    }
    const verdict = await this.verdictOf(pending.userId)
    if (verdict !== 'yes') {
      attempt.state = verdict === 'age-limit' ? 'age-limit' : 'failed'
      await this.discard(pending, verdict)
      return { status: 'error', reason: verdict === 'unknown' ? 'unavailable' : 'access_denied' }
    }
    attempt.accountName = pending.accountName
    if (!(await this.link(attempt, 'confirming', pending.tokens, pending.accountName))) {
      await this.discard(pending, 'superseded')
      return { status: 'error', reason: 'invalid_state' }
    }
    attempt.state = 'connected'
    return { status: 'success' }
  }

  /** Forget the person's account here, and revoke it at Google. Forgotten here whatever Google says. */
  async disconnect(userId: string): Promise<{ disconnected: boolean; revoked: boolean }> {
    // The attempts are dropped at once, and a link already writing is let finish before the account
    // is read: whichever came first, nothing is left linked.
    await this.dropAttemptsOf(userId)
    await this.writing
    const account = await this.of(userId)
    if (account === null) return { disconnected: false, revoked: false }
    const token = account.refreshToken !== '' ? account.refreshToken : account.accessToken
    const revoked = token === '' ? false : await this.deps.oauth.revoke(token)
    await this.change((accounts) => accounts.filter((entry) => entry.userId !== userId))
    await this.deps.cache.remove([`subs:${userId}`])
    this.deps.logger.info('youtube account disconnected', { meta: { userId, revoked } })
    return { disconnected: true, revoked }
  }

  private async accessToken(
    account: StoredAccount,
  ): Promise<string | 'needs-sign-in' | 'unreachable'> {
    if (account.needsSignIn) return 'needs-sign-in'
    if (
      account.accessToken !== '' &&
      account.accessExpiresAt - ACCESS_MARGIN_MS > this.deps.now()
    ) {
      return account.accessToken
    }
    const client = clientOf(await this.deps.settings())
    if (client === null) return 'unreachable'
    const answer = await this.deps.oauth.refresh(client, account.refreshToken)
    if (!answer.ok) {
      if (answer.failure !== 'sign-in-refused') return 'unreachable'
      await this.markNeedsSignIn(account.userId)
      return 'needs-sign-in'
    }
    const { accessToken, expiresInSec, refreshToken } = answer.value
    const now = this.deps.now()
    await this.change((accounts) =>
      accounts.map((entry) =>
        entry.userId === account.userId
          ? {
              ...entry,
              accessToken,
              accessExpiresAt: now + expiresInSec * 1000,
              refreshToken: refreshToken ?? entry.refreshToken,
            }
          : entry,
      ),
    )
    return accessToken
  }

  private async markNeedsSignIn(userId: string): Promise<void> {
    await this.change((accounts) =>
      accounts.map((entry) => (entry.userId === userId ? { ...entry, needsSignIn: true } : entry)),
    )
    this.deps.logger.warn('youtube account: Google refused the stored sign-in', {
      meta: { userId },
    })
  }

  /**
   * The person's subscriptions: what was read in the last hour, else read now (bounded pages). A
   * second ask for the same person while one is under way waits for the same answer.
   */
  subscriptions(userId: string, by: Asker): Promise<SubscriptionsRead> {
    const flying = this.subscriptionFlights.get(userId)
    if (flying !== undefined) return flying
    const flight = this.readSubscriptions(userId, by).finally(() =>
      this.subscriptionFlights.delete(userId),
    )
    this.subscriptionFlights.set(userId, flight)
    return flight
  }

  private async readSubscriptions(userId: string, by: Asker): Promise<SubscriptionsRead> {
    const account = await this.of(userId)
    if (account === null) return { ok: false, reason: 'no-account' }
    const key = `subs:${userId}`
    const kept = await this.deps.cache.get(key, SubscriptionsSchema, Number.MAX_SAFE_INTEGER)
    if (kept !== null && this.deps.now() - kept.fetchedAt <= SUBSCRIPTIONS_FRESH_MS) {
      return { ok: true, channels: kept.value, readAt: kept.fetchedAt }
    }
    const orKept = (
      reason: 'unreachable' | 'reads-finished' | 'share-finished',
    ): SubscriptionsRead =>
      kept === null
        ? {
            ok: false,
            reason,
            until: reason === 'unreachable' ? null : nextPacificMidnight(this.deps.now()),
          }
        : { ok: true, channels: kept.value, readAt: kept.fetchedAt }
    const token = await this.accessToken(account)
    if (token === 'needs-sign-in') return { ok: false, reason: 'needs-sign-in' }
    if (token === 'unreachable') return orKept('unreachable')
    const channels: Subscription[] = []
    let pageToken: string | undefined
    for (let page = 0; page < SUBSCRIPTION_PAGES_MAX; page += 1) {
      const cursor = pageToken
      const { read, failure } = await this.deps.reads.accountCall(by, 'subscriptions.list', () =>
        this.deps.api.subscriptions({ kind: 'account', accessToken: token }, cursor),
      )
      if (!read.ok) {
        // Only a sign-in Google no longer accepts asks the person to sign in again.
        if (failure === 'sign-in-refused') {
          await this.markNeedsSignIn(userId)
          return { ok: false, reason: 'needs-sign-in' }
        }
        if (read.reason === 'api-not-enabled') {
          return { ok: false, reason: 'api-not-enabled', until: null }
        }
        return orKept(
          read.reason === 'reads-finished' || read.reason === 'share-finished'
            ? read.reason
            : 'unreachable',
        )
      }
      for (const { snippet } of read.value.items) {
        const channelId = snippet.resourceId?.channelId
        if (channelId === undefined) continue
        const thumbs = snippet.thumbnails
        channels.push({
          channelId,
          title: cleanText(snippet.title),
          thumbnailUrl: thumbs?.['medium']?.url ?? thumbs?.['default']?.url ?? null,
        })
      }
      pageToken = read.value.nextPageToken
      if (pageToken === undefined) break
    }
    await this.deps.cache.put(key, channels)
    return { ok: true, channels, readAt: this.deps.now() }
  }

  /** A person who is gone: their tokens leave the keychain and Google is told. */
  async removePerson(userId: string): Promise<void> {
    await this.disconnect(userId)
    await this.deps.cache.remove([`subs:${userId}`])
  }
}
