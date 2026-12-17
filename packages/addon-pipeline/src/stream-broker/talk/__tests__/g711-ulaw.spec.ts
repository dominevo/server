import { describe, expect, it } from 'vitest'

import { decodeUlawToS16le } from '../g711-ulaw.js'

describe('decodeUlawToS16le', () => {
  it('decodes the G.711 reference points to little-endian s16', () => {
    const pcm = decodeUlawToS16le(Uint8Array.from([0xff, 0x7f, 0x80, 0x00]))
    expect([0, 2, 4, 6].map((o) => pcm.readInt16LE(o))).toEqual([0, 0, 32124, -32124])
  })

  it('doubles the length: 8 kHz mono in, 8 kHz mono out', () => {
    expect(decodeUlawToS16le(new Uint8Array(800)).length).toBe(1600)
  })
})
