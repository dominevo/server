/**
 * One outbound JSON GET with every bound it needs: a timeout over the whole exchange, a body counted
 * as it arrives, no redirect to another host, and a failure that is a typed reason instead of an
 * error text. Nothing here returns or logs the URL: a service may carry a key or a position in it.
 */

export type BoundedJsonResult =
  | { readonly ok: true; readonly body: unknown; readonly headers: Headers }
  | {
      readonly ok: false
      readonly reason: 'timeout' | 'unreachable' | 'too-large' | 'not-json' | 'status'
      /** The HTTP status, on `status` only. */
      readonly status?: number
      /** What `Retry-After` asked for, when the service sent it. */
      readonly retryAfterMs?: number
    }

export interface BoundedJsonRequest {
  readonly fetchFn: typeof fetch
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly timeoutMs: number
  readonly maxBytes: number
  /** For a `Retry-After` that names a date. */
  readonly now: () => number
}

/** `Retry-After` is seconds or an HTTP date; anything else is no answer. */
export function retryAfterMsOf(header: string | null, nowMs: number): number | undefined {
  if (header === null || header.trim() === '') return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return seconds >= 0 ? Math.round(seconds * 1_000) : undefined
  const at = Date.parse(header)
  return Number.isNaN(at) ? undefined : Math.max(0, at - nowMs)
}

/** `Cache-Control: max-age` in ms; `undefined` when the service names none. */
export function maxAgeMsOf(header: string | null): number | undefined {
  const match = header === null ? null : /(?:^|[,\s])max-age=(\d{1,9})/i.exec(header)
  return match?.[1] === undefined ? undefined : Number(match[1]) * 1_000
}

/** The body as text, or `null` once it passes `maxBytes` (the stream is cancelled there). */
async function readBoundedText(res: Response, maxBytes: number): Promise<string | null> {
  if (res.body === null) return ''
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

export async function fetchBoundedJson(request: BoundedJsonRequest): Promise<BoundedJsonResult> {
  const signal = AbortSignal.timeout(request.timeoutMs)
  try {
    const res = await request.fetchFn(request.url, {
      headers: { accept: 'application/json', ...request.headers },
      signal,
      redirect: 'error',
    })
    if (!res.ok) {
      await res.body?.cancel()
      const retryAfterMs = retryAfterMsOf(res.headers.get('retry-after'), request.now())
      return {
        ok: false,
        reason: 'status',
        status: res.status,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      }
    }
    const text = await readBoundedText(res, request.maxBytes)
    if (text === null) return { ok: false, reason: 'too-large' }
    try {
      const body: unknown = JSON.parse(text)
      return { ok: true, body, headers: res.headers }
    } catch {
      return { ok: false, reason: 'not-json' }
    }
  } catch {
    // The thrown text can quote the URL, so only the kind of failure leaves this function.
    return { ok: false, reason: signal.aborted ? 'timeout' : 'unreachable' }
  }
}
