import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { isRemoteUrl } from './image-source.js'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const IMAGE_TIMEOUT_MS = 20_000
const MAX_REDIRECTS = 3

/** Read a response body, aborting as soon as it passes `cap`: the rest is never buffered. */
export async function readCapped(response: Response, cap: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (declared > cap) throw new Error('image too large')
  if (response.body === null) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > cap) {
      await reader.cancel()
      throw new Error('image too large')
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks, total)
}

function v4Private(address: string): boolean {
  const [a = 0, b = 0] = address.split('.').map(Number)
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

/** Loopback, private, link-local, ULA, CGNAT, multicast and unspecified addresses, v4 and v6. */
export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) return v4Private(address)
  if (kind !== 6) return true
  const lower = address.toLowerCase()
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped?.[1] !== undefined) return v4Private(mapped[1])
  if (lower === '::' || lower === '::1') return true
  return /^(fe[89ab]|f[cd]|ff)/.test(lower)
}

export type HostResolver = (host: string) => Promise<readonly string[]>

const resolveAll: HostResolver = async (host) =>
  (await lookup(host, { all: true })).map((entry) => entry.address)

/** The server asked to slow down. `retryAfterMs` is its `Retry-After`, or `null` when it named none. The message keeps the `HTTP 429` wording. */
export class RateLimitedError extends Error {
  constructor(readonly retryAfterMs: number | null) {
    super('HTTP 429')
    this.name = 'RateLimitedError'
  }
}

/**
 * The request never left this machine: the address was refused, the name did not resolve, or no
 * connection could be opened. A caller that counts what it sends does not count this one.
 */
export class NotSentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotSentError'
  }
}

/** Connection failures that happen before a single byte of the request is written. */
const NOT_CONNECTED = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
])

function neverConnected(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const cause: unknown = error.cause
  const code: unknown =
    typeof cause === 'object' && cause !== null ? Reflect.get(cause, 'code') : null
  return typeof code === 'string' && NOT_CONNECTED.has(code)
}

/** A refused answer whose body the caller asked for (`readErrorBody`). The message keeps the `HTTP <status>` wording. */
export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`HTTP ${status}`)
    this.name = 'HttpStatusError'
  }
}

const MAX_ERROR_BODY_BYTES = 4096

/** `Retry-After` as milliseconds: delta-seconds or an HTTP date; `null` when absent or unreadable. */
export function retryAfterMsOf(value: string | null, now: number = Date.now()): number | null {
  if (value === null || value.trim() === '') return null
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000))
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : Math.max(0, at - now)
}

export interface RemoteFetchDeps {
  readonly fetchImpl?: typeof fetch
  readonly resolve?: HostResolver
}

/** Extra request headers for an API call; sent only to the origin the call started at, never to a redirect target. */
export interface RemoteFetchInit {
  readonly headers?: Readonly<Record<string, string>>
  /** A POST with this body (a login, a GraphQL query); sent to the starting origin only, never replayed after a redirect. */
  readonly body?: string
  /** Keep the start of a refused answer's body on the error (`HttpStatusError`). */
  readonly readErrorBody?: boolean
  /** Follow a redirect only when it stays on the origin the call started at; any other is refused. */
  readonly sameOriginRedirects?: boolean
}

/** A remote body. An image fetch carries no credential; an API call may pass headers in `init`. */
export type RemoteFetch = (url: string, init?: RemoteFetchInit) => Promise<Buffer>

/**
 * https only, at most 3 redirects each re-validated, every address the host resolves to must be
 * public, no credential, a bounded time and a streamed size cap.
 * A resolver answer can differ from the one `fetch` gets (rebinding): the host check narrows, not closes, that window.
 */
export function createRemoteFetch(deps: RemoteFetchDeps = {}): RemoteFetch {
  const doFetch = deps.fetchImpl ?? fetch
  const resolve = deps.resolve ?? resolveAll
  return async (start, init) => {
    let url = start
    const startOrigin = isRemoteUrl(start) ? new URL(start).origin : ''
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      // A refusal before the first hop left nothing on the wire; after a redirect something was sent.
      const unsent = (message: string): Error =>
        hop === 0 ? new NotSentError(message) : new Error(message)
      if (!isRemoteUrl(url)) throw unsent('only an https URL is fetched')
      const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
      let addresses: readonly string[]
      try {
        addresses = isIP(host) === 0 ? await resolve(host) : [host]
      } catch {
        throw unsent('host refused: the name did not resolve')
      }
      if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
        throw unsent('host refused: not a public address')
      }
      const sameOrigin = new URL(url).origin === startOrigin
      let response: Response
      try {
        response = await doFetch(url, {
          redirect: 'manual',
          ...(sameOrigin && init?.headers !== undefined ? { headers: { ...init.headers } } : {}),
          ...(hop === 0 && init?.body !== undefined ? { method: 'POST', body: init.body } : {}),
          signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
        })
      } catch (error) {
        if (hop === 0 && neverConnected(error)) throw new NotSentError('no connection was opened')
        throw error
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (location === null) throw new Error('redirect without a location')
        url = new URL(location, url).toString()
        if (init?.sameOriginRedirects === true && new URL(url).origin !== startOrigin) {
          throw new Error('redirect to another origin refused')
        }
        continue
      }
      if (response.status === 429) {
        throw new RateLimitedError(retryAfterMsOf(response.headers.get('retry-after')))
      }
      if (!response.ok) {
        if (init?.readErrorBody !== true) throw new Error(`HTTP ${response.status}`)
        const body = await readCapped(response, MAX_ERROR_BODY_BYTES).catch(() => Buffer.alloc(0))
        throw new HttpStatusError(response.status, body.toString('utf8'))
      }
      return readCapped(response, MAX_IMAGE_BYTES)
    }
    throw new Error('too many redirects')
  }
}

export const httpRemoteFetch: RemoteFetch = createRemoteFetch()
