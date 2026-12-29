import { expect, it } from 'vitest'
import { adtsFrame } from '../../watch-audio/__tests__/adts-fixture.js'
import { AdtsReader, withoutAdtsHeader } from '../adts-reader.js'
import { aacLcConfig, declaredAacConfig, frameMs } from '../audio-config.js'

it('describes AAC as a page is told: the string, the shape, and the bytes for its decoder', () => {
  expect(aacLcConfig({ sampleRate: 16_000, channels: 1 })).toEqual({
    codec: 'aac',
    sampleRate: 16_000,
    channels: 1,
    codecString: 'mp4a.40.2',
    specificConfig: Uint8Array.from([0x14, 0x08]),
  })
  expect(aacLcConfig({ sampleRate: 16_001, channels: 1 })).toBeNull()
  expect(aacLcConfig({ sampleRate: 16_000, channels: 0 })).toBeNull()
  expect(frameMs({ sampleRate: 16_000 })).toBe(64)
})

it('keeps the bytes a camera declared', () => {
  const declared = Uint8Array.from([0x11, 0x90, 0x56, 0xe5, 0x00])
  expect(declaredAacConfig(declared)).toMatchObject({
    sampleRate: 48_000,
    channels: 2,
    codecString: 'mp4a.40.2',
    specificConfig: declared,
  })
  expect(declaredAacConfig(Uint8Array.from([0x14]))).toBeNull()
  // The channels are left to the frames.
  expect(declaredAacConfig(Uint8Array.from([0x14, 0x00]))).toBeNull()
})

it('cuts frames out of any split of the bytes, and takes their header off', () => {
  const reader = new AdtsReader()
  const bytes = Buffer.concat([Buffer.from([1, 0xff]), adtsFrame(20), adtsFrame(30)])
  const frames = [...bytes].flatMap((byte) => reader.push(Buffer.from([byte])))
  expect(frames.map(({ raw, sampleRate }) => [raw, sampleRate])).toEqual([
    [Buffer.alloc(20, 0x11), 16_000],
    [Buffer.alloc(30, 0x11), 16_000],
  ])
})

it('takes the header off a frame that has one, and leaves the others alone', () => {
  expect(withoutAdtsHeader(adtsFrame(20))).toEqual(Buffer.alloc(20, 0x11))
  const raw = Uint8Array.from([0x21, 0x1b, 0x80])
  expect(withoutAdtsHeader(raw)).toBe(raw)
})
