/**
 * A response body, written as fast as the peer takes it (D447): nothing is read from the disk that
 * the socket has not made room for, and a peer that takes nothing for the deadline is cut.
 */
import type { ServerResponse } from 'node:http'

/** `cut`: the peer stopped taking bytes. `closed`: it went away. */
export type SendOutcome = 'sent' | 'cut' | 'closed'

/** What is read here of an open file. */
export interface ReadableFile {
  read(
    buffer: Buffer,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesRead: number }>
}

const CHUNK_BYTES = 256 * 1024

type Wait = 'done' | 'closed' | 'timeout'

function waitFor(
  res: ServerResponse,
  event: 'drain' | 'finish',
  deadlineMs: number,
  begin?: () => void,
): Promise<Wait> {
  return new Promise((resolve) => {
    const settle = (outcome: Wait): void => {
      clearTimeout(timer)
      res.off(event, onEvent)
      res.off('close', onClose)
      resolve(outcome)
    }
    const onEvent = (): void => settle('done')
    const onClose = (): void => settle('closed')
    const timer = setTimeout(() => settle('timeout'), deadlineMs)
    res.once(event, onEvent)
    res.once('close', onClose)
    begin?.()
  })
}

/** `file` is read and not closed; `bytes` is how much of it the headers promised. */
export async function sendFile(
  res: ServerResponse,
  file: ReadableFile,
  bytes: number,
  deadlineMs: number,
): Promise<SendOutcome> {
  let at = 0
  while (at < bytes) {
    if (res.destroyed) return 'closed'
    const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, bytes - at))
    const { bytesRead } = await file.read(buffer, 0, buffer.length, at)
    if (bytesRead === 0) {
      // Shorter than promised: a broken connection says so, a short body would not.
      res.destroy()
      return 'closed'
    }
    at += bytesRead
    if (res.destroyed) return 'closed'
    if (res.write(buffer.subarray(0, bytesRead))) continue
    const waited = await waitFor(res, 'drain', deadlineMs)
    if (waited === 'closed') return 'closed'
    if (waited === 'timeout') {
      res.destroy()
      return 'cut'
    }
  }
  return finish(res, deadlineMs)
}

export async function sendBody(
  res: ServerResponse,
  body: Uint8Array | string,
  deadlineMs: number,
): Promise<SendOutcome> {
  if (res.destroyed) return 'closed'
  return finish(res, deadlineMs, body)
}

async function finish(
  res: ServerResponse,
  deadlineMs: number,
  body?: Uint8Array | string,
): Promise<SendOutcome> {
  const ended = await waitFor(res, 'finish', deadlineMs, () => void res.end(body))
  if (ended === 'timeout') {
    res.destroy()
    return 'cut'
  }
  return ended === 'done' || res.writableFinished ? 'sent' : 'closed'
}
