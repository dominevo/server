import { ARTIFACT_MAX_BYTES } from '@dominevo/types'
import type { Readable } from 'node:stream'

/**
 * What to do with the rest of a body that grew past the cap: `destroy` the stream (the right
 * thing for a body WE pulled, such as a fetched URL), or `drain` it, discarding what arrives
 * without keeping it (the right thing for a request body: hanging up on a client that is still
 * writing resets the connection and it never sees the answer).
 */
/** How much of a drained body is discarded before the stream is destroyed after all. */
export const ARTIFACT_DRAIN_EXTRA_BYTES: number = 1024 * 1024

export type OverflowMode = 'destroy' | 'drain'

/**
 * Read a body into one buffer, up to {@link ARTIFACT_MAX_BYTES}. Resolves `null` as soon as the
 * body grows past the cap, without waiting for the rest; rejects when the stream fails or closes
 * before its end. A drained stream keeps being consumed, nothing of it is kept.
 */
export function readCapped(stream: Readable, onOverflow: OverflowMode): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      finish()
    }
    let discarded = 0
    stream.on('data', (chunk: Buffer | string) => {
      const piece = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      if (settled) {
        // Draining: nothing is kept, and a writer that does not stop is cut.
        discarded += piece.length
        if (discarded > ARTIFACT_DRAIN_EXTRA_BYTES) stream.destroy()
        return
      }
      size += piece.length
      if (size <= ARTIFACT_MAX_BYTES) {
        chunks.push(piece)
        return
      }
      chunks.length = 0
      if (onOverflow === 'destroy') stream.destroy()
      settle(() => resolve(null))
    })
    stream.on('end', () => settle(() => resolve(Buffer.concat(chunks))))
    stream.on('error', (err: Error) => settle(() => reject(err)))
    stream.on('close', () => settle(() => reject(new Error('the body closed before it ended'))))
  })
}
