import { describe, expect, it } from 'vitest'
import { adtsFramerOf } from '../adts'

describe('a frame with a header', () => {
  it('says its rate, its channels and how long it is', () => {
    // As an encoder writes them: low complexity, 16 kHz, mono, a frame of 200 bytes.
    const frame = adtsFramerOf(Uint8Array.of(0x14, 0x08))?.(new Uint8Array(200).fill(7))
    expect(Array.from(frame?.subarray(0, 8) ?? [])).toEqual([
      0xff, 0xf1, 0x60, 0x40, 0x19, 0xff, 0xfc, 7,
    ])
    expect(frame).toHaveLength(207)
  })

  it('is the same for two channels at 48 kHz, whatever follows in the config', () => {
    const frame = adtsFramerOf(Uint8Array.of(0x11, 0x90, 0x56, 0xe5, 0x00))?.(Uint8Array.of(1))
    expect(Array.from(frame ?? [])).toEqual([0xff, 0xf1, 0x4c, 0x80, 0x01, 0x1f, 0xfc, 1])
  })

  it('is not made of one that is longer than the header can say', () => {
    expect(adtsFramerOf(Uint8Array.of(0x14, 0x08))?.(new Uint8Array(8_190))).toBeNull()
  })

  it.each([
    ['nothing', []],
    ['one byte', [0x14]],
    ['sound whose upper half is made up', [0x2b, 0x92, 0x08]],
    ['a rate that is written out', [0x17, 0x80, 0x1f, 0x40, 0x08]],
    ['channels that have no number', [0x14, 0x00]],
    ['frames of 960 samples', [0x14, 0x0c]],
  ])('cannot be made for %s', (_, config) => {
    expect(adtsFramerOf(Uint8Array.from(config))).toBeNull()
  })
})
