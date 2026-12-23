import { ARTIFACT_MAX_BYTES } from '@dominevo/types'
import type { Readable } from 'node:stream'

/**
 * What to do with the rest of a body that grew past the cap: `destroy` the stream (the right
 * thing for a body WE pulled, such as a fetched URL), or `drain` it, discarding what arrives
 * without keeping it (the right thing for a request body: closing a connection whose peer is
 * still writing resets it, and a reset reaches the peer before the answer it has not read yet).
 */
export type OverflowMode = 'destroy' | 'drain'

/**
 * How much of a drained body is discarded past the cap. A body that ends within it is taken to
 * its end, so its writer gets the answer in whatever order it sends and reads. Past it the
 * stream is PAUSED, never destroyed: the writer stalls and can still read the answer; closing
 * the connection is its owner's decision, on its own clock (planning#1525).
 */
export const ARTIFACT_DRAIN_EXTRA_BYTES: number = 32 * 1024 * 1024

/**
 * Read a body into one buffer, up to {@link ARTIFACT_MAX_BYTES}. Resolves `null` as soon as the
 * body grows past the cap, without waiting for the rest; rejects when the stream fails or closes
 * before its end. A drained stream keeps being consumed up to {@link ARTIFACT_DRAIN_EXTRA_BYTES},
 * nothing of it is kept.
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
        // Draining: nothing is kept, and a writer that does not stop is no longer read.
        discarded += piece.length
        if (discarded > ARTIFACT_DRAIN_EXTRA_BYTES) stream.pause()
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
