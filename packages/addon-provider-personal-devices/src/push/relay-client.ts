/**
 * The hub's side of the push relay: send one sealed payload with the phone's `rdc_` credential,
 * and revoke a relay device. Plain HTTPS through an injected `fetch`; every answer the relay can
 * give maps to a typed outcome, so the caller decides what each one means for the phone.
 *
 * Relay contract (public relay, `/api/v1/relay/*`):
 *  - `POST push`  Bearer credential, `{ payload, priority }`: 200 sent, 400 invalid-payload,
 *    401 unknown credential, 403 revoked | hub-blocked | app-not-allowed, 410 gone,
 *    429 rate-limited, 502 failed, 404 the relay feature is off.
 *  - `DELETE devices/:id` Bearer credential: 200 revoked, 401 wrong credential, 404 unknown or off.
 */

export type RelayFetch = (
  url: string,
  init: {
    readonly method: string
    readonly headers: Readonly<Record<string, string>>
    readonly body?: string
    readonly signal?: AbortSignal
  },
) => Promise<{ readonly status: number; text(): Promise<string> }>

/** A payload the relay accepts: opaque envelope `e`, a neutral aps alert, and `n` (a string). */
export interface RelayPayload {
  readonly aps: Readonly<Record<string, unknown>>
  readonly e: string
  readonly n?: string
}

export interface RelaySendRequest {
  readonly baseUrl: string
  readonly credential: string
  readonly payload: RelayPayload
  readonly priority: 5 | 10
}

/** Why a send did not reach APNs; `credential-lost` and `gone` end the phone's push. */
export type RelaySendOutcome =
  | { readonly kind: 'sent' }
  | { readonly kind: 'relay-disabled' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number | null }
  | { readonly kind: 'credential-lost'; readonly reason: 'unknown-credential' | 'revoked' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'invalid-payload'; readonly problems: readonly string[] }
  | { readonly kind: 'failed'; readonly status: number | null; readonly reason: string }

/** What a revoke achieved. `unauthorized` can never succeed with this credential. */
export type RelayRevokeOutcome = 'revoked' | 'not-found' | 'gone' | 'unauthorized'

const REQUEST_TIMEOUT_MS = 15_000
const API_PREFIX = '/api/v1/relay'

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${API_PREFIX}${path}`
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
  constructor(private readonly doFetch: RelayFetch) {}

  async send(request: RelaySendRequest): Promise<RelaySendOutcome> {
    let response: { readonly status: number; text(): Promise<string> }
    try {
      response = await this.doFetch(endpoint(request.baseUrl, '/push'), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${request.credential}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ payload: request.payload, priority: request.priority }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (err: unknown) {
      return {
        kind: 'failed',
        status: null,
        reason: err instanceof Error ? err.message : String(err),
      }
    }
    const status = response.status
    if (status >= 200 && status < 300) return { kind: 'sent' }
    const body = parseJsonObject(await response.text().catch(() => ''))
    const relayStatus = relayStatusOf(body)
    switch (status) {
      case 404:
        return { kind: 'relay-disabled' }
      case 401:
        return { kind: 'credential-lost', reason: 'unknown-credential' }
      case 403:
        return relayStatus === 'revoked' || relayStatus === null
          ? { kind: 'credential-lost', reason: 'revoked' }
          : { kind: 'refused', reason: relayStatus }
      case 410:
        return { kind: 'gone' }
      case 429:
        return { kind: 'rate-limited', retryAfter: retryAfterOf(body) }
      case 400:
        return { kind: 'invalid-payload', problems: problemsOf(body) }
      default:
        return { kind: 'failed', status, reason: relayStatus ?? `HTTP ${status}` }
    }
  }

  /**
   * Revoke a relay device with its own credential. Throws on a network error or a 5xx so the
   * caller retries; answers a value for every definite reply.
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
      },
    )
    const status = response.status
    if (status >= 200 && status < 300) return 'revoked'
    if (status === 404) return 'not-found'
    if (status === 410) return 'gone'
    if (status === 401 || status === 403) return 'unauthorized'
    throw new Error(`relay revoke answered HTTP ${status}`)
  }
}
