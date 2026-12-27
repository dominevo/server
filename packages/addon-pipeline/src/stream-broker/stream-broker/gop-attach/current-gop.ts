import type { EncodedPacket } from '@dominevo/types'
import { backingStoreBytes, detachFromPool } from '../owned-buffer.js'

/** A GOP larger than this is not kept: whoever attaches in it waits for the next keyframe. */
export const CURRENT_GOP_MAX_BYTES = 8 * 1024 * 1024

/**
 * The pictures of a source since its last keyframe, whatever its pre-buffer is set to. A conversion
 * has no pre-buffer, and who joins one would wait for the next keyframe of the encoder (D1293).
 */
export class CurrentGop {
  private pictures: EncodedPacket[] = []
  private bytes = 0

  /** Every video packet of the source, in the order it came. */
  push(packet: EncodedPacket): void {
    if (packet.keyframe || packet.isPlaceholder === true) this.clear()
    if (packet.isPlaceholder === true) return
    if (!packet.keyframe && this.pictures.length === 0) return
    const data = detachFromPool(packet.data)
    this.pictures.push(data === packet.data ? packet : { ...packet, data })
    this.bytes += backingStoreBytes(data)
    if (this.bytes > CURRENT_GOP_MAX_BYTES) this.clear()
  }

  packets(): readonly EncodedPacket[] {
    return [...this.pictures]
  }

  private clear(): void {
    this.pictures = []
    this.bytes = 0
  }
}
