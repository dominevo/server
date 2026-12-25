import type { Readable } from 'node:stream'

/**
 * A whole body in memory, or `null` when it is over `maxBytes` (it is still read to its end, and dropped).
 * Rejects when it breaks off, where the stream says so: a node stream that is cut ENDS like a whole one, so
 * whoever reads one compares it with what was announced. Listeners and not an iterator: an iterator destroys a duplex at its end, and
 * the answer of a save goes back on the same one.
 */
export function collectBody(stream: Readable, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    if (stream.destroyed && !stream.readableEnded) return reject(new Error('the body broke off'))
    const chunks: Buffer[] = []
    let bytes = 0
    stream.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes <= maxBytes) chunks.push(Buffer.from(chunk))
    })
    stream.once('end', () => resolve(bytes > maxBytes ? null : Buffer.concat(chunks)))
    stream.once('error', reject)
    stream.once('close', () => reject(new Error('the body broke off')))
    // A peer-bytes body arrives paused, and a `data` listener does not start a paused stream.
    stream.resume()
  })
}
