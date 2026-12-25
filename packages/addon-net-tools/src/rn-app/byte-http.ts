/**
 * byte-http — one request to the app's byte plane, its answer in memory. `XMLHttpRequest` and not `fetch`: the
 * phone's `fetch` answers only when the whole body is there, so a whole file sent instead of a part could not be
 * stopped at its first line.
 */
import { NetBytesError } from './net-transfer.js'

type RequestEvent = 'readystatechange' | 'load' | 'error' | 'timeout' | 'abort'

/** What this module uses of an `XMLHttpRequest`. */
export interface ByteRequest {
  responseType: XMLHttpRequestResponseType
  timeout: number
  readonly readyState: number
  readonly status: number
  readonly response: unknown
  open(method: string, url: string): void
  setRequestHeader(name: string, value: string): void
  getResponseHeader(name: string): string | null
  addEventListener(type: RequestEvent, listener: () => void): void
  send(body?: string): void
  abort(): void
}

export interface ByteHttpDeps {
  readonly hubUrl: (path: string) => string
  readonly headers: (url: string) => Record<string, string> | undefined
  /** The platform's request; a spec gives its own. */
  readonly request?: () => ByteRequest
}

/** The status and headers, before any of the body. */
export interface AnswerHead {
  readonly status: number
  readonly header: (name: string) => string | null
}

export interface ByteAnswer extends AnswerHead {
  readonly body: Uint8Array
  /** The caller did not want this body: it was cut off, and `body` is empty. */
  readonly stopped: boolean
}

export interface ByteCall {
  readonly method: 'GET' | 'PUT'
  /** The path on the hub, the query included. */
  readonly path: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  /** The whole call, its body included; then it is cut off and rejects with `timeout`. Every call has one. */
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  /** Asked once, when the status is known: `true` cuts the answer off there. */
  readonly unwanted?: (head: AnswerHead) => boolean
}

const HEADERS_RECEIVED = 2
const NO_BODY = new Uint8Array()

/** The three ways a request ends with no answer. */
export const NO_ANSWER = { network: 'network', timeout: 'timeout', aborted: 'aborted' } as const

const failed = (reason: keyof typeof NO_ANSWER): NetBytesError => new NetBytesError(reason, 0)

export function isAborted(err: unknown): boolean {
  return err instanceof NetBytesError && err.reason === NO_ANSWER.aborted
}

/** Rejects with a `NetBytesError` named `network`, `timeout` or `aborted`; any status is an answer. */
export function callPlane(deps: ByteHttpDeps, call: ByteCall): Promise<ByteAnswer> {
  if (call.signal?.aborted === true) return Promise.reject(failed('aborted'))
  return new Promise((resolve, reject) => {
    const request = deps.request === undefined ? new XMLHttpRequest() : deps.request()
    const url = deps.hubUrl(call.path)
    let asked = false
    const head = (): AnswerHead => ({
      status: request.status,
      header: (name) => request.getResponseHeader(name),
    })
    const stop = (): void => request.abort()
    const settle = (end: () => void) => (): void => {
      clearTimeout(late)
      call.signal?.removeEventListener('abort', stop)
      end()
    }
    request.open(call.method, url)
    request.responseType = 'arraybuffer'
    request.timeout = call.timeoutMs
    for (const [name, value] of Object.entries({ ...deps.headers(url), ...call.headers }))
      request.setRequestHeader(name, value)
    request.addEventListener('readystatechange', () => {
      if (asked || request.readyState < HEADERS_RECEIVED || request.status === 0) return
      asked = true
      const known = head()
      if (call.unwanted?.(known) !== true) return
      // Read before the abort, which clears them; settled first, so that the abort says nothing.
      const { status } = known
      const kept = new Map(
        ['content-length', 'content-range'].map((name) => [name, known.header(name)]),
      )
      settle(() =>
        resolve({ status, header: (n) => kept.get(n) ?? null, body: NO_BODY, stopped: true }),
      )()
      request.abort()
    })
    request.addEventListener(
      'load',
      settle(() => {
        const { response } = request
        const body = response instanceof ArrayBuffer ? new Uint8Array(response) : NO_BODY
        resolve({ ...head(), body, stopped: false })
      }),
    )
    request.addEventListener(
      'error',
      settle(() => reject(failed('network'))),
    )
    request.addEventListener(
      'timeout',
      settle(() => reject(failed('timeout'))),
    )
    request.addEventListener(
      'abort',
      settle(() => reject(failed('aborted'))),
    )
    call.signal?.addEventListener('abort', stop)
    // The platform's own limit may count from the last byte, or not be kept: this one always ends the call.
    const late = setTimeout(() => {
      settle(() => reject(failed('timeout')))()
      request.abort()
    }, call.timeoutMs)
    request.send(call.body)
  })
}

/** A small JSON or text body. */
export const bodyText = (answer: ByteAnswer): string => new TextDecoder('utf-8').decode(answer.body)
