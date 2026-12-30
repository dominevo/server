/**
 * The hub's side of the push relay: send one sealed payload with the phone's `rdc_` credential,
 * and revoke a relay device. Plain HTTPS through an injected `fetch`; every answer the relay can
 * give maps to a typed outcome, so the caller decides what each one means for the phone.
 *
 * Relay contract (public relay, `/api/v1/relay/*`):
 *  - `POST push`  Bearer credential, `{ payload, priority }`: 200 sent, 400 invalid-payload,
 *    401 unknown credential, 403 revoked | hub-blocked | app-not-allowed, 410 gone,
 *    429 rate-limited, 502 failed, 404 the relay feature is off.
 *  - R0 (planning#1242): an alert push also carries `expiration` (`apns-expiration`, epoch seconds)
 *    and `collapseId` (`apns-collapse-id`, <= 64 bytes) beside `payload` and `priority`; the sealed
 *    plaintext carries `exp` (the same epoch seconds) for the phone's extension. A relay without R0
 *    ignores `expiration` on an alert push and refuses `collapseId` with a bare 400.
 *  - `POST push` with `pushType: 'voip'` (D1160): `{ payload: { e, n, f }, priority: 10,
 *    pushType: 'voip', expiration }`, no `aps`. The relay sends it to the CALL token of the relay
 *    device, as a call push. Besides the answers above it says 422 `no-voip-token` (the phone
 *    never registered a PushKit token with the relay) and 410 `gone` with a `tokenKind`
 *    (`voip` | `alert`) naming WHICH token APNs declared dead. A relay that does not know the type
 *    answers 400; an older relay's 410 carries no `tokenKind`.
 *  - `POST push` with `pushType: 'widgets'` (planning#1443): `{ payload: { aps: { 'content-changed':
 *    true } }, priority: 5, pushType: 'widgets' }` and no other key: the sealed envelope does not
 *    apply, the system carries no data for a widget reload. Besides the answers above it says 422
 *    `no-widget-token` and 410 `gone` with `tokenKind: 'widgets'`, 429 with its own bucket. A relay
 *    that does not know the type answers 400.
 *  - A device registered with an FCM token (Android, D1337) takes `voip` pushes only. The relay
 *    says 422 `calls-only` for any other push, 503 `fcm-unavailable` when it cannot use Firebase,
 *    502 `fcm-failed` after its own one retry, and 410 `gone` with `tokenKind: 'voip'` for a dead
 *    token. The hub sends a ring once and forgets nothing but on that 410.
 *  - `DELETE devices/:id` Bearer credential: 200 revoked, 401 wrong credential, 404 unknown or off.
 */

import { describeFetchFailure } from './fetch-failure.js'

export type RelayFetch = (
  url: string,
  init: {
    readonly method: string
    readonly headers: Readonly<Record<string, string>>
    readonly body?: string
    readonly signal?: AbortSignal
    /** The relay never redirects; following one would carry the credential to another host. */
    readonly redirect: 'error'
  },
) => Promise<{ readonly status: number; text(): Promise<string> }>

/** A payload the relay accepts: opaque envelope `e`, a neutral aps alert, and `n` (a string). */
export interface RelayPayload {
  readonly aps: Readonly<Record<string, unknown>>
  readonly e: string
  readonly n?: string
  /** Base64url fingerprint of the public key `e` was sealed for; the phone picks its private key by it. */
  readonly f: string
}

/** A call push: the sealed ring only. It has no `aps`, the app's process receives it itself. */
export interface RelayCallPayload {
  readonly e: string
  /** The call id: every push of one ring carries the same one. */
  readonly n: string
  readonly f: string
}

export interface RelayCallRequest {
  readonly baseUrl: string
  readonly credential: string
  readonly payload: RelayCallPayload
  /** Epoch SECONDS after which the push service must stop retrying: a late ring rings for nobody. */
  readonly expiration: number
}

export interface RelaySendRequest {
  readonly baseUrl: string
  readonly credential: string
  readonly payload: RelayPayload
  readonly priority: 5 | 10
  /**
   * `apns-expiration`, UTC epoch seconds. An alert push has carried none until R0: the relay
   * ignored the field on an alert push, so an older relay still answers as it always did.
   */
  readonly expiration?: number
  /**
   * `apns-collapse-id`, at most 64 bytes. A relay older than R0 refuses the unknown field with a
   * 400; the client then sends again without it and, when that succeeds, remembers for an hour.
   */
  readonly collapseId?: string
}

/**
 * Which token a `gone` answer is about: the phone's alert or call token, or the Watch app's own
 * call token (planning#1305).
 */
export const RELAY_TOKEN_KINDS = ['voip', 'alert', 'watch-voip', 'widgets'] as const
export type RelayTokenKind = (typeof RELAY_TOKEN_KINDS)[number]

export interface RelayWidgetReloadRequest {
  readonly baseUrl: string
  readonly credential: string
}

/** A walkie wake: a call push to the phone's call token, or to the Watch app's call token. */
export type RelayWakeTarget = 'voip' | 'watch-voip'

export interface RelayWakeRequest {
  readonly baseUrl: string
  readonly credential: string
  readonly payload: RelayCallPayload
  readonly target: RelayWakeTarget
  /** Epoch SECONDS; a walkie wake is worthless late. */
  readonly expiration: number
}

/** Why a send did not reach APNs; `credential-lost` and `gone` end the phone's push. */
export type RelaySendOutcome =
  | { readonly kind: 'sent' }
  | { readonly kind: 'relay-disabled' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number | null }
  | { readonly kind: 'credential-lost'; readonly reason: 'unknown-credential' | 'revoked' }
  | { readonly kind: 'gone'; readonly tokenKind?: RelayTokenKind }
  | { readonly kind: 'no-voip-token' }
  /** The relay sends only calls to this device (D1337). */
  | { readonly kind: 'calls-only' }
  /** The relay cannot use Firebase: nothing about this phone. */
  | { readonly kind: 'fcm-unavailable' }
  /** Firebase failed the message, the relay's retry included. */
  | { readonly kind: 'fcm-failed' }
  /** The relay has no Watch call token for this device (planning#1305): the hub's copy is stale. */
  | { readonly kind: 'no-watch-token' }
  /** The relay has no widget token for this device (planning#1443): the hub's flag is stale. */
  | { readonly kind: 'no-widget-token' }
  | { readonly kind: 'invalid-token-kind' }
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'invalid-payload'; readonly problems: readonly string[] }
  | {
      readonly kind: 'failed'
      readonly status: number | null
      readonly reason: string
      /** The request certainly never left the hub (no name, refused, unreachable); absent = unknown. */
      readonly neverLeft?: true
    }

/**
 * What a revoke achieved. `unauthorized` (the relay's own "invalid credential") and `rejected`
 * (any other 4xx, a 400 among them) are final: retrying cannot make them succeed.
 */
export type RelayRevokeOutcome = 'revoked' | 'not-found' | 'gone' | 'unauthorized' | 'rejected'

/** A revoke that may succeed later: network error, 5xx, 429, or an answer that is not the relay's. */
export class RelayRetryableError extends Error {}

const REQUEST_TIMEOUT_MS = 15_000
/** A relay that refused `collapseId` is asked again after this, so an upgraded relay gets collapse back. */
const COLLAPSE_MEMO_TTL_MS = 60 * 60 * 1000
const API_PREFIX = '/api/v1/relay'

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${API_PREFIX}${path}`
}

/** The relay's hostname (no port), to keep it out of a failure's reason; empty when not a URL. */
function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname
  } catch {
    return ''
  }
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed))
      : {}
  } catch {
    return {}
  }
}

/** The relay nests its error body as `{ status }` or `{ message: { status } }` depending on the filter. */
function relayStatusOf(body: Record<string, unknown>): string | null {
  if (typeof body.status === 'string') return body.status
  const message = body.message
  if (typeof message === 'object' && message !== null && 'status' in message) {
    return typeof message.status === 'string' ? message.status : null
  }
  return null
}

/** The relay's own 401 body: Nest's `{ message: 'invalid credential' }`. */
function isInvalidCredential(body: Record<string, unknown>): boolean {
  return body.message === 'invalid credential'
}

/** `tokenKind` of a 410, flat or Nest-nested; anything but the two known kinds is absent. */
function tokenKindOf(body: Record<string, unknown>): RelayTokenKind | undefined {
  const nested = typeof body.message === 'object' && body.message !== null ? body.message : body
  const kind = 'tokenKind' in nested ? nested.tokenKind : undefined
  return RELAY_TOKEN_KINDS.find((known) => known === kind)
}

function problemsOf(body: Record<string, unknown>): string[] {
  const nested = typeof body.message === 'object' && body.message !== null ? body.message : body
  const problems = 'problems' in nested ? nested.problems : undefined
  return Array.isArray(problems) ? problems.filter((p): p is string => typeof p === 'string') : []
}

function retryAfterOf(body: Record<string, unknown>): number | null {
  const nested = typeof body.message === 'object' && body.message !== null ? body.message : body
  const value = 'retryAfter' in nested ? nested.retryAfter : undefined
  return typeof value === 'number' ? value : null
}

export class RelayClient {
  /** Relay URL -> epoch ms until which it is not sent `collapseId` (it refused it with a bare 400). */
  private readonly withoutCollapseId = new Map<string, number>()

  constructor(
    private readonly doFetch: RelayFetch,
    private readonly hooks: {
      /** Called once per relay URL and memo window, when collapse is turned off after a bare 400. */
      readonly onCollapseUnsupported?: (baseUrl: string) => void
      readonly now?: () => number
    } = {},
  ) {}

  private collapseOff(baseUrl: string): boolean {
    const until = this.withoutCollapseId.get(baseUrl)
    if (until === undefined) return false
    if (until > (this.hooks.now ?? Date.now)()) return true
    this.withoutCollapseId.delete(baseUrl)
    return false
  }

  async send(request: RelaySendRequest): Promise<RelaySendOutcome> {
    const body = {
      payload: request.payload,
      priority: request.priority,
      ...(request.expiration === undefined ? {} : { expiration: request.expiration }),
    }
    if (request.collapseId === undefined || this.collapseOff(request.baseUrl)) {
      return this.post(request.baseUrl, request.credential, body)
    }
    const outcome = await this.post(request.baseUrl, request.credential, {
      ...body,
      collapseId: request.collapseId,
    })
    // The relay's own invalid-payload answer lists problems; a bare validation 400 is an older relay.
    if (outcome.kind !== 'invalid-payload' || outcome.problems.length > 0) return outcome
    const retry = await this.post(request.baseUrl, request.credential, body)
    // Only a retry that SUCCEEDS proves collapseId was the cause.
    if (retry.kind === 'sent') {
      this.withoutCollapseId.set(
        request.baseUrl,
        (this.hooks.now ?? Date.now)() + COLLAPSE_MEMO_TTL_MS,
      )
      this.hooks.onCollapseUnsupported?.(request.baseUrl)
    }
    return retry
  }

  /** A call push to the phone's call token: top priority, and an expiry. */
  sendCall(request: RelayCallRequest): Promise<RelaySendOutcome> {
    return this.post(request.baseUrl, request.credential, {
      payload: request.payload,
      priority: 10,
      pushType: 'voip',
      expiration: request.expiration,
    })
  }

  /**
   * A walkie wake (planning#1305). The phone's goes as a call push, `pushType: 'voip'` to its
   * call token; the Watch's as `pushType: 'voip'` with `tokenKind: 'watch-voip'`. Both: no `aps`,
   * priority 10, the sealed `{ e, n, f }`.
   */
  sendWake(request: RelayWakeRequest): Promise<RelaySendOutcome> {
    const route =
      request.target === 'voip'
        ? { pushType: 'voip' }
        : { pushType: 'voip', tokenKind: 'watch-voip' }
    return this.post(request.baseUrl, request.credential, {
      payload: request.payload,
      priority: 10,
      ...route,
      expiration: request.expiration,
    })
  }

  /**
   * A widget reload (planning#1443): the one fixed body the relay validates, priority 5 (the
   * system budgets widget pushes and a higher one would not be sent sooner).
   */
  sendWidgetReload(request: RelayWidgetReloadRequest): Promise<RelaySendOutcome> {
    return this.post(request.baseUrl, request.credential, {
      payload: { aps: { 'content-changed': true } },
      priority: 5,
      pushType: 'widgets',
    })
  }

  private async post(
    baseUrl: string,
    credential: string,
    body: Readonly<Record<string, unknown>>,
  ): Promise<RelaySendOutcome> {
    let response: { readonly status: number; text(): Promise<string> }
    try {
      response = await this.doFetch(endpoint(baseUrl, '/push'), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${credential}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
      })
    } catch (err: unknown) {
      const failure = describeFetchFailure(err, hostOf(baseUrl))
      return {
        kind: 'failed',
        status: null,
        reason: failure.reason,
        ...(failure.neverLeft ? { neverLeft: true as const } : {}),
      }
    }
    const status = response.status
    if (status >= 200 && status < 300) return { kind: 'sent' }
    const answer = parseJsonObject(await response.text().catch(() => ''))
    const relayStatus = relayStatusOf(answer)
    switch (status) {
      case 404:
        return { kind: 'relay-disabled' }
      // Only the relay's own explicit body ends a phone's push: a bare 401/403/410 may come from a
      // proxy in front of it, and is a transient failure.
      case 401:
        return isInvalidCredential(answer)
          ? { kind: 'credential-lost', reason: 'unknown-credential' }
          : { kind: 'failed', status, reason: 'HTTP 401 without the relay body' }
      case 403:
        if (relayStatus === 'revoked') return { kind: 'credential-lost', reason: 'revoked' }
        return relayStatus === 'hub-blocked' || relayStatus === 'app-not-allowed'
          ? { kind: 'refused', reason: relayStatus }
          : { kind: 'failed', status, reason: 'HTTP 403 without the relay body' }
      case 410:
        if (relayStatus !== 'gone') {
          return { kind: 'failed', status, reason: 'HTTP 410 without the relay body' }
        }
        return tokenKindOf(answer) === undefined
          ? { kind: 'gone' }
          : { kind: 'gone', tokenKind: tokenKindOf(answer) }
      case 422:
        switch (relayStatus) {
          case 'no-voip-token':
            return { kind: 'no-voip-token' }
          case 'no-watch-token':
            return { kind: 'no-watch-token' }
          case 'no-widget-token':
            return { kind: 'no-widget-token' }
          case 'invalid-token-kind':
            return { kind: 'invalid-token-kind' }
          case 'calls-only':
            return { kind: 'calls-only' }
          default:
            return { kind: 'failed', status, reason: relayStatus ?? 'HTTP 422' }
        }
      case 502:
      case 503:
        // Only the relay's own body names these; a proxy's 502/503 stays a plain failure.
        if (status === 502 && relayStatus === 'fcm-failed') return { kind: 'fcm-failed' }
        if (status === 503 && relayStatus === 'fcm-unavailable') return { kind: 'fcm-unavailable' }
        return { kind: 'failed', status, reason: relayStatus ?? `HTTP ${status}` }
      case 429:
        return { kind: 'rate-limited', retryAfter: retryAfterOf(answer) }
      case 400:
        return { kind: 'invalid-payload', problems: problemsOf(answer) }
      default:
        return {
          kind: 'failed',
          status,
          reason: relayStatus ?? `HTTP ${status}`,
        }
    }
  }

  /**
   * Revoke a relay device with its own credential. A value for every definite reply; throws
   * `RelayRetryableError` (or the network error itself) when a retry may still succeed.
   */
  async revoke(input: {
    readonly baseUrl: string
    readonly relayDeviceId: string
    readonly credential: string
  }): Promise<RelayRevokeOutcome> {
    const response = await this.doFetch(
      endpoint(input.baseUrl, `/devices/${encodeURIComponent(input.relayDeviceId)}`),
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${input.credential}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
      },
    )
    const status = response.status
    if (status >= 200 && status < 300) return 'revoked'
    if (status === 404) return 'not-found'
    if (status === 410) return 'gone'
    if (status === 401 || status === 403) {
      const body = parseJsonObject(await response.text().catch(() => ''))
      if (isInvalidCredential(body)) return 'unauthorized'
      throw new RelayRetryableError(`relay revoke answered HTTP ${status} without the relay body`)
    }
    if (status === 429 || status === 408 || status >= 500) {
      throw new RelayRetryableError(`relay revoke answered HTTP ${status}`)
    }
    return 'rejected'
  }
}
