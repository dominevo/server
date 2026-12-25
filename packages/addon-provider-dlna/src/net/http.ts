import * as http from 'node:http'

/** Why a renderer gave no usable HTTP answer. The message never carries the address asked. */
export type HttpFailure = 'timeout' | 'unreachable' | 'too-large' | 'redirect'

export class HttpError extends Error {
  constructor(
    readonly kind: HttpFailure,
    detail?: string,
  ) {
    super(detail === undefined ? `http ${kind}` : `http ${kind}: ${detail}`)
    this.name = 'HttpError'
  }
}

export interface HttpRequest {
  readonly url: URL
  readonly method: 'GET' | 'POST'
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  /** For the whole exchange, connect to last byte: a renderer that drips bytes does not extend it. */
  readonly timeoutMs: number
  readonly maxBytes: number
}

export interface HttpAnswer {
  readonly status: number
  readonly text: string
}

function errorCode(err: Error): string {
  return 'code' in err && typeof err.code === 'string' ? err.code : 'error'
}

/**
 * One plain HTTP exchange with a device nobody vouches for: bounded in time and size, and a redirect
 * is an error, never followed, so the device cannot send the hub to another host.
 */
export function httpExchange(request: HttpRequest): Promise<HttpAnswer> {
  return new Promise((resolve, reject) => {
    let settled = false
    const body = request.body === undefined ? undefined : Buffer.from(request.body, 'utf8')
    const req = http.request(
      request.url,
      {
        method: request.method,
        agent: false,
        headers: {
          ...request.headers,
          Connection: 'close',
          ...(body === undefined ? {} : { 'Content-Length': String(body.length) }),
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400) {
          fail(new HttpError('redirect', String(status)))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > request.maxBytes) {
            fail(new HttpError('too-large'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve({ status, text: Buffer.concat(chunks).toString('utf8') })
        })
        res.on('error', (err) => fail(new HttpError('unreachable', errorCode(err))))
      },
    )
    const timer = setTimeout(() => fail(new HttpError('timeout')), request.timeoutMs)
    function fail(error: HttpError): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      req.destroy()
      reject(error)
    }
    req.on('error', (err) => fail(new HttpError('unreachable', errorCode(err))))
    req.end(body)
  })
}
