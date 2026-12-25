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
 * Read a body into one buffer, up to {@link ARTIFACT_MAX_BYTES}. Resolves `null` as soon as the
 * body grows past the cap, without waiting for the rest; rejects when the stream fails or closes
 * before its end. A drained stream keeps being consumed and is NEVER paused here: nothing of it
 * is kept, and a paused request that its writer has finished sending looks idle to whoever pools
 * the connection, so the next request on it hangs (planning#1525). How long and how much is
 * discarded is the caller's to bound (`discardRequestBody`).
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
    stream.on('data', (chunk: Buffer | string) => {
      // Settled and still flowing: a drained body, taken and dropped.
      if (settled) return
      const piece = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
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
    // A peer-bytes body arrives paused, and a `data` listener does not start a paused stream.
    stream.resume()
  })
}
