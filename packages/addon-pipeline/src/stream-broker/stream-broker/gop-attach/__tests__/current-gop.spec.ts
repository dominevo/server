/** What is kept of a conversion for those who attach to it (D1293). */
import type { EncodedPacket } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CURRENT_GOP_MAX_BYTES, CurrentGop } from '../current-gop.js'

const picture = (pts: number, over: Partial<EncodedPacket> = {}): EncodedPacket => ({
  ...{ type: 'video', data: Buffer.alloc(8, pts), pts, dts: pts, keyframe: false, codec: 'h264' },
  ...over,
})
const key = (pts: number): EncodedPacket => picture(pts, { keyframe: true })

describe('the current GOP', () => {
  const held = (...packets: readonly EncodedPacket[]): readonly number[] => {
    const gop = new CurrentGop()
    for (const packet of packets) gop.push(packet)
    return gop.packets().map(({ pts }) => pts)
  }

  it('begins at the last keyframe', () => {
    expect(held(picture(1), key(2), picture(3), key(4), picture(5))).toEqual([4, 5])
    expect(held(picture(1), picture(2))).toEqual([])
  })

  it('a placeholder ends it, and is not in it', () => {
    const placeholder = picture(2, { isPlaceholder: true, keyframe: true })
    expect(held(key(1), placeholder, picture(3))).toEqual([])
  })

  it('one that is too large is let go until the next keyframe', () => {
    const large = picture(2, { data: Buffer.alloc(CURRENT_GOP_MAX_BYTES) })
    expect(held(key(1), large, picture(3))).toEqual([])
    expect(held(key(1), large, picture(3), key(4))).toEqual([4])
  })
})
