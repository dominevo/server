/**
 * Writes a response body the way D447 asks: honour `write()`'s return, await `drain`, and cut a
 * peer that never drains instead of holding the body in memory for ever.
 *
 * The body is written in chunks so a large segment meets backpressure part-way, not only at the
 * end. The headers are the caller's (`writeHead`); this owns the body and the end of the response.
 * Every exit is a named outcome, which the caller logs.
 */
import type { ServerResponse } from 'node:http'

/** What became of one response body. */
export type DrainOutcome =
  /** Every byte was handed to the socket and the response finished. */
  | 'sent'
  /** The peer did not take the bytes inside the deadline; the socket was destroyed. */
  | 'cut'
  /** The peer went away (or the response ended elsewhere) before the body was done. */
  | 'closed'

export interface WriteBodyOptions {
  /** How long the peer may stall with the socket buffer full before it is cut. */
  readonly deadlineMs: number
  readonly chunkBytes?: number
}

const DEFAULT_CHUNK_BYTES = 64 * 1024

const isGone = (res: ServerResponse): boolean => res.destroyed || res.writableEnded

/** Resolves when `drain` fires, `closed` when the socket goes, `timeout` when the deadline passes. */
function waitForDrain(
  res: ServerResponse,
  deadlineMs: number,
): Promise<'drained' | 'closed' | 'timeout'> {
  return new Promise((resolve) => {
    const done = (outcome: 'drained' | 'closed' | 'timeout'): void => {
      clearTimeout(timer)
      res.off('drain', onDrain)
      res.off('close', onClose)
      resolve(outcome)
    }
    const onDrain = (): void => done('drained')
    const onClose = (): void => done('closed')
    const timer = setTimeout(() => done('timeout'), deadlineMs)
    timer.unref?.()
    res.once('drain', onDrain)
    res.once('close', onClose)
  })
}

export async function writeBodyWithDrain(
  res: ServerResponse,
  body: Uint8Array,
  options: WriteBodyOptions,
): Promise<DrainOutcome> {
  const chunkBytes = options.chunkBytes ?? DEFAULT_CHUNK_BYTES
  for (let offset = 0; offset < body.length; offset += chunkBytes) {
    if (isGone(res)) return 'closed'
    const accepted = res.write(body.subarray(offset, offset + chunkBytes))
    if (accepted) continue
    const waited = await waitForDrain(res, options.deadlineMs)
    if (waited === 'closed') return 'closed'
    if (waited === 'timeout') {
      res.destroy()
      return 'cut'
    }
  }
  if (isGone(res)) return 'closed'
  const finished = new Promise<'finish' | 'close' | 'timeout'>((resolve) => {
    const done = (outcome: 'finish' | 'close' | 'timeout'): void => {
      clearTimeout(timer)
      res.off('finish', onFinish)
      res.off('close', onClose)
      resolve(outcome)
    }
    const onFinish = (): void => done('finish')
    const onClose = (): void => done('close')
    const timer = setTimeout(() => done('timeout'), options.deadlineMs)
    timer.unref?.()
    res.once('finish', onFinish)
    res.once('close', onClose)
  })
  res.end()
  const end = await finished
  if (end === 'finish') return 'sent'
  if (end === 'timeout') {
    res.destroy()
    return 'cut'
  }
  return res.writableFinished ? 'sent' : 'closed'
}
