/**
 * Pump an OPEN file stream into an HTTP response, at the pace the peer reads it (D447).
 *
 * One body writer for every producer that streams a file: the peer-bytes `offerFile` and the
 * artifact store's byte plane. `pipe` honours `write()`'s return natively, so nothing is held in
 * this process beyond the socket buffer; the stall timer decides a peer that has taken NOTHING for
 * `stallMs` (a half-open connection never emits `drain`) and cuts it. Every exit is one log line:
 * `sent`, `stalled` (cut) or `peer-gone`.
 *
 * `pipe` is attached FIRST and the byte counter after it, both synchronously: a `data` listener
 * puts the stream in flowing mode from the next tick, so a counter attached in a later tick than
 * the pipe would count a stream that had already started (D597).
 */
import { once } from 'node:events'
import type { Readable, Writable } from 'node:stream'
import type { IScopedLogger } from '@dominevo/types'

export type PumpOutcome = 'sent' | 'cut'

export interface PumpBodyArgs {
  readonly stream: Readable
  readonly res: Writable
  readonly stallMs: number
  readonly now: () => number
  readonly logger: IScopedLogger
  /** What the body IS, for the log line. A kind, not a filename. */
  readonly label: string
  readonly deviceId?: number
  /** The length the headers promised, or null when none was. */
  readonly declaredBytes: number | null
  /** Where the bytes come from, for the log line (`file`). */
  readonly source: string
  /** How often the stall check runs; at least a second in production. */
  readonly checkEveryMs?: number
}

/** `sent` when the whole body went out, `cut` when the peer stalled or went away. */
export async function pumpBody(args: PumpBodyArgs): Promise<PumpOutcome> {
  const { stream, res, stallMs, now, logger, label, source } = args
  const deviceTags = args.deviceId !== undefined ? { tags: { deviceId: args.deviceId } } : {}
  const startedAt = now()
  let sent = 0
  let lastProgressAt = now()
  stream.pipe(res)
  stream.on('data', (chunk: string | Buffer) => {
    sent += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
    lastProgressAt = now()
  })
  const stallTimer = setInterval(
    () => {
      if (now() - lastProgressAt < stallMs) return
      clearInterval(stallTimer)
      logger.warn('peer-bytes: body cut before it was complete', {
        ...deviceTags,
        meta: { label, branch: 'stalled', sent, stallMs, source },
      })
      stream.destroy()
      res.destroy()
    },
    args.checkEveryMs ?? Math.max(1_000, Math.floor(stallMs / 4)),
  )
  stallTimer.unref()
  // `end` is recorded synchronously: on a reader that keeps up, the response can close in the very
  // tick the stream ends, and a finished body must never be reported as cut.
  let streamEnded = false
  stream.once('end', () => {
    streamEnded = true
  })
  const failure: { error: Error | null } = { error: null }
  stream.once('error', (err: Error) => {
    failure.error = err
  })
  await Promise.race([
    once(stream, 'end'),
    new Promise<void>((resolve) => {
      res.once('close', () => {
        resolve()
      })
    }),
  ]).catch(() => undefined)
  clearInterval(stallTimer)
  if (streamEnded) {
    logger.info('peer-bytes: body sent', {
      ...deviceTags,
      meta: { label, bytes: sent, tookMs: now() - startedAt, source },
    })
    return 'sent'
  }
  stream.destroy()
  if (failure.error !== null) {
    // The headers are out with a Content-Length that will never be met: cut the socket, or the
    // client waits for bytes that cannot come.
    res.destroy()
    logger.warn('peer-bytes: body cut before it was complete', {
      ...deviceTags,
      meta: {
        label,
        branch: 'stream-error',
        sent,
        of: args.declaredBytes,
        source,
        error: failure.error.message,
      },
    })
    return 'cut'
  }
  logger.warn('peer-bytes: body cut before it was complete', {
    ...deviceTags,
    meta: { label, branch: 'peer-gone', sent, of: args.declaredBytes, source },
  })
  return 'cut'
}
