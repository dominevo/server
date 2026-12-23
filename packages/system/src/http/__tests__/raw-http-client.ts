import { connect, type Socket } from 'node:net'

/**
 * A client that speaks HTTP/1.1 by hand over one socket, so a spec decides the order of every
 * write and read itself: an HTTP library hides which bytes were sent before which were read.
 */
export interface RawHttpClient {
  readonly socket: Socket
  /** Everything received so far, as latin1 text. */
  readonly received: () => string
  /** Forget what was received (before a second exchange on the same connection). */
  readonly forget: () => void
  /** Resolves with the match once the received text matches; rejects if the socket closes first. */
  readonly waitFor: (pattern: RegExp) => Promise<RegExpExecArray>
  /** Resolves once the write was accepted by the kernel; rejects when it failed. */
  readonly write: (data: string | Buffer) => Promise<void>
  /** Resolves when the socket has closed, with the write or read error that closed it, if any. */
  readonly closed: Promise<string | null>
}

interface Waiter {
  readonly pattern: RegExp
  readonly resolve: (match: RegExpExecArray) => void
  readonly reject: (err: Error) => void
}

export interface RawHttpClientOptions {
  /** Start with the socket paused: nothing is read until the spec calls `socket.resume()`. */
  readonly paused?: boolean
}

export function rawHttpClient(port: number, options: RawHttpClientOptions = {}): RawHttpClient {
  const socket = connect({ host: '127.0.0.1', port })
  if (options.paused === true) socket.pause()
  let text = ''
  let failure: string | null = null
  let over = false
  let waiters: Waiter[] = []
  const settle = (): void => {
    waiters = waiters.filter((waiter) => {
      const match = waiter.pattern.exec(text)
      if (match !== null) {
        waiter.resolve(match)
        return false
      }
      if (over) {
        waiter.reject(
          new Error(`closed before ${String(waiter.pattern)} (${failure ?? 'no error'})`),
        )
        return false
      }
      return true
    })
  }
  socket.on('data', (piece: Buffer) => {
    text += piece.toString('latin1')
    settle()
  })
  const closed = new Promise<string | null>((done) => {
    socket.on('error', (err) => {
      failure = err.message
    })
    socket.on('close', () => {
      over = true
      settle()
      done(failure)
    })
  })
  return {
    socket,
    received: () => text,
    forget: () => {
      text = ''
    },
    waitFor: (pattern) =>
      new Promise<RegExpExecArray>((resolve, reject) => {
        waiters.push({ pattern, resolve, reject })
        settle()
      }),
    write: (data) =>
      new Promise<void>((resolve, reject) => {
        socket.write(data, (err) => (err ? reject(err) : resolve()))
      }),
    closed,
  }
}

/** One `Transfer-Encoding: chunked` chunk of `size` bytes. */
export function chunkOf(size: number): Buffer {
  return Buffer.concat([
    Buffer.from(`${size.toString(16)}\r\n`),
    Buffer.alloc(size, 1),
    Buffer.from('\r\n'),
  ])
}

/** The end of a chunked body. */
export const LAST_CHUNK = '0\r\n\r\n'

/** The head of a chunked PUT, with any extra header lines. */
export function chunkedPutHead(
  path: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): string {
  const extra = Object.entries(extraHeaders)
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join('')
  return `PUT ${path} HTTP/1.1\r\nhost: spec\r\n${extra}transfer-encoding: chunked\r\n\r\n`
}
