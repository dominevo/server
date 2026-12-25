/** A scripted stand-in for the platform's request: it answers in the order a browser does. */
import type { ByteHttpDeps, ByteRequest } from '../byte-http.js'

export interface ScriptedAnswer {
  readonly status: number
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string | Uint8Array
  /** No answer at all. */
  readonly end?: 'error' | 'timeout' | 'never'
}

export interface SentRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string | undefined
  readonly timeout: number
  readonly aborted: boolean
  readonly bodyRead: boolean
}

const bytesOf = (body: string | Uint8Array | undefined): Uint8Array =>
  typeof body === 'string' ? new TextEncoder().encode(body) : (body ?? new Uint8Array())

export function scriptedPlane(answers: readonly ScriptedAnswer[]): {
  readonly deps: ByteHttpDeps
  readonly sent: () => readonly SentRequest[]
} {
  const sent: (() => SentRequest)[] = []
  const request = (): ByteRequest => {
    const answer = answers[sent.length] ?? { status: 0, end: 'error' }
    const listeners = new Map<string, (() => void)[]>()
    const emit = (type: string): void => {
      for (const listener of listeners.get(type) ?? []) listener()
    }
    const headers: Record<string, string> = {}
    let method = ''
    let url = ''
    let body: string | undefined
    let aborted = false
    let bodyRead = false
    let readyState = 0
    let status = 0
    const self: ByteRequest = {
      responseType: '',
      timeout: 0,
      get readyState() {
        return readyState
      },
      get status() {
        return status
      },
      get response() {
        const bytes = bytesOf(answer.body)
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      },
      open: (m, u) => {
        method = m
        url = u
      },
      setRequestHeader: (name, value) => {
        headers[name.toLowerCase()] = value
      },
      getResponseHeader: (name) => (status === 0 ? null : (answer.headers?.[name] ?? null)),
      addEventListener: (type, listener) => {
        listeners.set(type, [...(listeners.get(type) ?? []), listener])
      },
      send: (sentBody) => {
        body = sentBody
        queueMicrotask(() => {
          if (answer.end === 'never' || aborted) return
          if (answer.end !== undefined) return emit(answer.end)
          readyState = 2
          status = answer.status
          emit('readystatechange')
          if (aborted) return
          readyState = 4
          bodyRead = true
          emit('readystatechange')
          emit('load')
        })
      },
      abort: () => {
        aborted = true
        status = 0
        emit('abort')
      },
    }
    sent.push(() => ({ method, url, headers, body, timeout: self.timeout, aborted, bodyRead }))
    return self
  }
  return {
    deps: {
      hubUrl: (path) => `https://hub.example.com${path}`,
      headers: () => ({ authorization: 'Bearer t' }),
      request,
    },
    sent: () => sent.map((read) => read()),
  }
}
