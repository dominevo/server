/**
 * Where an OAuth round-trip ends: the admin-ui completion route
 * (`/sso-complete`, the page every popup sign-in already lands on), with the
 * OUTCOME in the URL fragment.
 *
 * The outcome is a status plus a reason CODE from a closed list. It never
 * carries a token, a code, a client secret or a free-form error message: the
 * page words each code itself, and an unknown code reads as `unknown` rather
 * than being echoed. Fragment only, so nothing here reaches a server log.
 *
 * Pure and browser-safe.
 */

/** The admin-ui route the hub's OAuth completions land on (relative to its mount). */
export const OAUTH_LANDING_PATH = '/sso-complete'

export const OAUTH_LANDING_REASONS = [
  'access_denied',
  'invalid_state',
  'invalid_request',
  'unknown_broker',
  'not_configured',
  'exchange_failed',
  'no_authorization_code',
  'no_refresh_token',
  'unavailable',
  'unknown',
] as const

export type OauthLandingReason = (typeof OAUTH_LANDING_REASONS)[number]

export function isOauthLandingReason(value: unknown): value is OauthLandingReason {
  return OAUTH_LANDING_REASONS.some((reason) => reason === value)
}

export interface OauthLandingOutcome {
  /**
   * `confirm`: the provider returned, and nothing is linked until whoever signed in there
   * confirms, on the page, the home account it is linked to (`oauthConfirmPath`). It needs
   * `addonId` and `integration`.
   */
  readonly status: 'success' | 'error' | 'confirm'
  /** The addon that ran the flow — names the integration page to return to, when known. */
  readonly addonId?: string
  /** The broker the flow signed in, when it was one. */
  readonly brokerId?: string
  /** An OAuth integration id (`export-alexa`), when the flow was an account link. */
  readonly integration?: string
  /** Why it failed; an error without one reads as `unknown`. */
  readonly reason?: OauthLandingReason
  /** What the flow did; absent means a sign-in (connect). */
  readonly action?: 'connect' | 'disconnect' | 'cli-login'
}

/**
 * The landing URL for `outcome`. `origin` is the hub address the flow already
 * runs on (from the `local-network` palette role, never a literal); `null`
 * gives a hub-relative URL.
 */
export function oauthLandingUrl(origin: string | null, outcome: OauthLandingOutcome): string {
  const params = new URLSearchParams({ return: 'oauth', status: outcome.status })
  if (outcome.addonId !== undefined) params.set('addon', outcome.addonId)
  if (outcome.brokerId !== undefined) params.set('broker', outcome.brokerId)
  if (outcome.integration !== undefined) params.set('integration', outcome.integration)
  if (outcome.status === 'error') params.set('reason', outcome.reason ?? 'unknown')
  if (outcome.action === 'disconnect' || outcome.action === 'cli-login') {
    params.set('action', outcome.action)
  }
  const base = origin === null ? '' : origin.replace(/\/+$/, '')
  return `${base}${OAUTH_LANDING_PATH}#${params.toString()}`
}

/** Parse the fragment of a landing URL; `null` for anything that is not one. */
export function parseOauthLandingFragment(hash: string): OauthLandingOutcome | null {
  if (!hash.startsWith('#')) return null
  const params = new URLSearchParams(hash.slice(1))
  if (params.get('return') !== 'oauth') return null
  const status = params.get('status')
  if (status !== 'success' && status !== 'error' && status !== 'confirm') return null
  const addonId = params.get('addon')
  const brokerId = params.get('broker')
  const integration = params.get('integration')
  const reasonRaw = params.get('reason')
  return {
    status,
    ...(addonId !== null && addonId.length > 0 ? { addonId } : {}),
    ...(brokerId !== null && brokerId.length > 0 ? { brokerId } : {}),
    ...(integration !== null && integration.length > 0 ? { integration } : {}),
    ...(status === 'error'
      ? { reason: isOauthLandingReason(reasonRaw) ? reasonRaw : 'unknown' }
      : {}),
    ...(params.get('action') === 'disconnect' ? { action: 'disconnect' as const } : {}),
    ...(params.get('action') === 'cli-login' ? { action: 'cli-login' as const } : {}),
  }
}

const CONFIRM_ID = /^[A-Za-z0-9._-]{1,64}$/

/**
 * The hub route a `confirm` landing talks to, relative to the hub: `GET` answers
 * {@link OauthConfirmView}, `POST` takes {@link OauthConfirmChoice} with the header
 * {@link OAUTH_CONFIRM_HEADER} and answers {@link OauthConfirmAnswer}. The browser is known by the
 * one-use cookie the return itself set, never by anything in an address. `null` for ids that are
 * not plain.
 */
export function oauthConfirmPath(addonId: string, integration: string): string | null {
  if (!CONFIRM_ID.test(addonId) || !CONFIRM_ID.test(integration)) return null
  return `/addon/${addonId}/${integration}/oauth/confirm`
}

/** A header a page of another site cannot send: required on the confirming `POST`. */
export const OAUTH_CONFIRM_HEADER = 'x-dominevo-confirm'

/** What the confirming page shows before anything is linked. Both are untrusted display text. */
export interface OauthConfirmView {
  /** The home account the sign-in would be linked to. */
  readonly person: string
  /** The provider account that signed in, when the provider told; else `null`. */
  readonly account: string | null
}

export interface OauthConfirmChoice {
  readonly accept: boolean
}

export interface OauthConfirmAnswer {
  readonly status: 'success' | 'error'
  readonly reason?: OauthLandingReason
}

export function parseOauthConfirmView(value: unknown): OauthConfirmView | null {
  if (typeof value !== 'object' || value === null) return null
  const person: unknown = Reflect.get(value, 'person')
  const account: unknown = Reflect.get(value, 'account')
  if (typeof person !== 'string' || person === '') return null
  return { person, account: typeof account === 'string' && account !== '' ? account : null }
}

export function parseOauthConfirmAnswer(value: unknown): OauthConfirmAnswer | null {
  if (typeof value !== 'object' || value === null) return null
  const status: unknown = Reflect.get(value, 'status')
  if (status === 'success') return { status }
  if (status !== 'error') return null
  const reason: unknown = Reflect.get(value, 'reason')
  return { status, reason: isOauthLandingReason(reason) ? reason : 'unknown' }
}
