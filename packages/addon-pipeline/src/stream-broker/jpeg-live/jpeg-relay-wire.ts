/**
 * The wire of a JPEG relay session (D1172): a node that holds a camera's source cuts the picture
 * and relays it to the hub as `[u32 BE length][jpeg bytes]` records over a node stream. Nothing
 * else travels: no sequence (the receiving plane numbers what it publishes), no timestamp (the
 * receiver's clock is the one a client compares against `X-Server-Now`).
 */

/** A record longer than this is a corrupt stream, never a picture. */
export const JPEG_RELAY_MAX_FRAME_BYTES = 768 * 1024

const HEADER_BYTES = 4

export function encodeJpegRelayFrame(jpeg: Buffer): Buffer {
  const out = Buffer.allocUnsafe(HEADER_BYTES + jpeg.length)
  out.writeUInt32BE(jpeg.length, 0)
  jpeg.copy(out, HEADER_BYTES)
  return out
}

/** Reassembles records from arbitrary chunking. A bad length is an error the caller ends the session on. */
export class JpegRelayFrameDecoder {
  private pending: Buffer = Buffer.alloc(0)

  /** Frames completed by `chunk`; throws on a record that cannot be a picture. */
  push(chunk: Buffer): readonly Buffer[] {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    const frames: Buffer[] = []
    while (this.pending.length >= HEADER_BYTES) {
      const length = this.pending.readUInt32BE(0)
      if (length === 0 || length > JPEG_RELAY_MAX_FRAME_BYTES) {
        throw new Error(`jpeg relay: record of ${String(length)} bytes`)
      }
      if (this.pending.length < HEADER_BYTES + length) break
      frames.push(this.pending.subarray(HEADER_BYTES, HEADER_BYTES + length))
      this.pending = this.pending.subarray(HEADER_BYTES + length)
    }
    return frames
  }
}
