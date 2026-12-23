/**
 * What a failed `fetch` to the relay tells: the cause that undici hides behind "fetch failed", and
 * whether the request CERTAINLY never left the hub.
 *
 * "Never left" is only an error raised before any byte was sent: the name did not resolve, the
 * connection was refused or timed out while connecting, the network was unreachable. Anything
 * after the connection was up (a reset, a request timeout, a half-read answer) may have reached
 * the relay, so it is unknown and a resend could duplicate the push.
 */

/** Error codes that are raised only before the request is written. */
const NEVER_LEFT_CODES: ReadonlySet<string> = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
])

/** What a failed fetch reports: a reason free of URL, token and payload, and the classification. */
export interface FetchFailure {
  readonly reason: string
  /** True only when the request certainly never left. Never `false`: absent = unknown. */
  readonly neverLeft: boolean
}

function codeOf(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : undefined
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The codes of every attempt behind a cause: an aggregate lists one error per address tried. */
function attemptCodes(cause: unknown): readonly (string | undefined)[] {
  if (
    typeof cause === 'object' &&
    cause !== null &&
    'errors' in cause &&
    Array.isArray(cause.errors)
  ) {
    const inner: readonly unknown[] = cause.errors
    if (inner.length > 0) return inner.map(codeOf)
  }
  return [codeOf(cause)]
}

/** Hides the relay's host wherever the error text names it. */
function withoutHost(text: string, host: string): string {
  return host === '' ? text : text.split(host).join('<relay>')
}

export function describeFetchFailure(err: unknown, relayHost: string): FetchFailure {
  const base = messageOf(err)
  const cause = err instanceof Error ? err.cause : undefined
  if (cause === undefined) return { reason: withoutHost(base, relayHost), neverLeft: false }
  const code = codeOf(cause)
  const detail = [code, messageOf(cause)].filter((part) => part !== undefined).join(' ')
  const codes = attemptCodes(cause)
  const neverLeft = codes.every((c) => c !== undefined && NEVER_LEFT_CODES.has(c))
  return { reason: withoutHost(`${base}: ${detail}`, relayHost), neverLeft }
}
