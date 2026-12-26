import { describe, expect, it } from 'vitest'
import { MEDIA_MAX_NALS } from '../limits.js'
import {
  type AudioConfig,
  type VideoConfig,
  decodeAudioConfig,
  decodeVideoConfig,
  encodeAudioConfig,
  encodeVideoConfig,
  joinNalUnits,
  splitNalUnits,
} from '../payloads.js'
import { fromHex, hex } from './bit-builder.js'

const VIDEO: VideoConfig = {
  codec: 'h264',
  width: 640,
  height: 360,
  codecString: 'avc1.4d001e',
  parameterSets: [fromHex('674d001e'), fromHex('68ee')],
}
const VIDEO_GOLDEN = `01 00 0280 0168 0b 02 ${hex(
  Uint8Array.from('avc1.4d001e', (c) => c.charCodeAt(0)),
)} 0004 674d001e 0002 68ee`
const AUDIO: AudioConfig = {
  codec: 'aac',
  channels: 1,
  sampleRate: 16000,
  codecString: 'mp4a.40.2',
  specificConfig: fromHex('1408'),
}
const AUDIO_GOLDEN = '01 01 09 02 00003e80 6d7034612e34302e32 1408'

describe('video config', () => {
  it('writes the golden bytes and reads them back', () => {
    expect(hex(encodeVideoConfig(VIDEO))).toBe(hex(fromHex(VIDEO_GOLDEN)))
    expect(decodeVideoConfig(fromHex(VIDEO_GOLDEN))).toEqual({ ok: true, value: VIDEO })
    const h265: VideoConfig = { ...VIDEO, codec: 'h265', codecString: 'hvc1.1.6.L120.90' }
    expect(encodeVideoConfig(h265)[0]).toBe(2)
    expect(decodeVideoConfig(encodeVideoConfig(h265))).toEqual({ ok: true, value: h265 })
  })

  it('refuses every truncation by name and reads past later additions', () => {
    const whole = fromHex(VIDEO_GOLDEN)
    for (let length = 0; length < whole.length; length += 1) {
      expect(decodeVideoConfig(whole.subarray(0, length))).toEqual({
        ok: false,
        reason: 'truncated',
      })
    }
    expect(decodeVideoConfig(fromHex(`${VIDEO_GOLDEN} 99`))).toEqual({ ok: true, value: VIDEO })
  })

  it('refuses what no decoder could use', () => {
    const swap = (at: number, value: number): Uint8Array =>
      fromHex(VIDEO_GOLDEN).fill(value, at, at + 1)
    expect(decodeVideoConfig(swap(0, 9))).toEqual({ ok: false, reason: 'unknown-codec' })
    expect(decodeVideoConfig(swap(7, 0))).toEqual({ ok: false, reason: 'malformed' })
    expect(decodeVideoConfig(swap(7, 33))).toEqual({ ok: false, reason: 'malformed' })
    expect(decodeVideoConfig(swap(8, 0x0a))).toEqual({ ok: false, reason: 'malformed' })
    expect(decodeVideoConfig(fromHex('01 00 0000 0168 01 01 61 0001 67'))).toEqual({
      ok: false,
      reason: 'malformed',
    })
    expect(decodeVideoConfig(fromHex('01 00 0280 0168 01 01 61 0000'))).toEqual({
      ok: false,
      reason: 'malformed',
    })
  })

  it('does not write a config it would refuse', () => {
    expect(() => encodeVideoConfig({ ...VIDEO, parameterSets: [] })).toThrow(RangeError)
    expect(() => encodeVideoConfig({ ...VIDEO, width: 0 })).toThrow(RangeError)
    expect(() => encodeVideoConfig({ ...VIDEO, codecString: 'è' })).toThrow(RangeError)
    expect(() => encodeVideoConfig({ ...VIDEO, codecString: '' })).toThrow(RangeError)
    expect(() => encodeVideoConfig({ ...VIDEO, parameterSets: [new Uint8Array(65536)] })).toThrow(
      RangeError,
    )
  })
})

describe('audio config', () => {
  it('writes the golden bytes and reads them back', () => {
    expect(hex(encodeAudioConfig(AUDIO))).toBe(hex(fromHex(AUDIO_GOLDEN)))
    expect(decodeAudioConfig(fromHex(AUDIO_GOLDEN))).toEqual({ ok: true, value: AUDIO })
  })

  it('refuses truncation, an unknown codec and impossible values', () => {
    const whole = fromHex(AUDIO_GOLDEN)
    for (let length = 0; length < whole.length; length += 1) {
      expect(decodeAudioConfig(whole.subarray(0, length))).toEqual({
        ok: false,
        reason: 'truncated',
      })
    }
    expect(decodeAudioConfig(fromHex('07 01 01 01 00003e80 61 14'))).toEqual({
      ok: false,
      reason: 'unknown-codec',
    })
    expect(decodeAudioConfig(fromHex('01 00 01 01 00003e80 61 14')).ok).toBe(false)
    expect(decodeAudioConfig(fromHex('01 01 01 01 00000000 61 14')).ok).toBe(false)
    expect(() => encodeAudioConfig({ ...AUDIO, channels: 0 })).toThrow(RangeError)
  })
})

describe('a video unit', () => {
  const nals = [fromHex('65aabb'), fromHex('41')]
  const golden = fromHex('00000003 65aabb 00000001 41')

  it('is every NAL behind a 4-byte length', () => {
    expect(joinNalUnits(nals)).toEqual(golden)
    expect(splitNalUnits(golden)).toEqual({ ok: true, value: nals })
  })

  it('refuses a cut, empty or lying unit without allocating for the claimed length', () => {
    expect(splitNalUnits(golden.subarray(0, 6))).toEqual({ ok: false, reason: 'truncated' })
    expect(splitNalUnits(golden.subarray(0, 9))).toEqual({ ok: false, reason: 'truncated' })
    expect(splitNalUnits(fromHex('ffffffff 65'))).toEqual({ ok: false, reason: 'truncated' })
    expect(splitNalUnits(fromHex('00000000'))).toEqual({ ok: false, reason: 'malformed' })
    expect(splitNalUnits(new Uint8Array(0))).toEqual({ ok: false, reason: 'empty' })
    const many = (count: number): Uint8Array =>
      Uint8Array.from({ length: count * 5 }, (_, at) => (at % 5 === 3 ? 1 : 0))
    expect(splitNalUnits(many(MEDIA_MAX_NALS)).ok).toBe(true)
    expect(splitNalUnits(many(MEDIA_MAX_NALS + 1))).toEqual({ ok: false, reason: 'too-many-nals' })
    expect(() =>
      joinNalUnits(Array.from({ length: MEDIA_MAX_NALS + 1 }, () => Uint8Array.of(1))),
    ).toThrow(RangeError)
    expect(() => joinNalUnits([])).toThrow(RangeError)
    expect(() => joinNalUnits([new Uint8Array(4 * 1024 * 1024)])).toThrow(RangeError)
  })
})
