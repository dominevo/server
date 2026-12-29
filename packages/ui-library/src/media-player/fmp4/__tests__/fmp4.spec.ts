import { type AudioConfig, joinNalUnits, type VideoConfig } from '@dominevo/types/media-protocol'
import { describe, expect, it } from 'vitest'
import {
  audioFragment,
  audioInitSegment,
  audioMimeOf,
  codecRecordOf,
  videoFragment,
  videoInitSegment,
  videoMimeOf,
} from '../index'

const bytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
const hexOf = (value: Uint8Array): string =>
  Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')

// Written by another muxer for a 320 x 180 test picture: the records below are ITS boxes.
const SPS = '6764000bacb202833f3e022000000300200000030281e28549'
const PPS = '68ebc3cb22c0'
const AVCC = `00000036617663430164000bffe10019${SPS}010006${PPS}fdf8f800`
const H265_VPS = '40010c01ffff01600000030090000003000003003c928090'
const H265_SPS =
  '42010101600000030090000003000003003ca00a080b9f7964a924caf0168080000003008000000504'
const H265_PPS = '4401c172b46240'
const HVCC_PROFILE = '01600000009000000000003c'

const h264: VideoConfig = {
  codec: 'h264',
  width: 320,
  height: 180,
  codecString: 'avc1.64000b',
  parameterSets: [bytes(SPS), bytes(PPS)],
}
const h265: VideoConfig = {
  codec: 'h265',
  width: 320,
  height: 180,
  codecString: 'hvc1.1.6.L60.90',
  parameterSets: [bytes(H265_VPS), bytes(H265_SPS), bytes(H265_PPS)],
}

interface Box {
  readonly type: string
  readonly body: Uint8Array
}
function boxesIn(data: Uint8Array): readonly Box[] {
  if (data.length === 0) return []
  const size = new DataView(data.buffer, data.byteOffset).getUint32(0)
  const type = String.fromCharCode(...data.subarray(4, 8))
  return [{ type, body: data.subarray(8, size) }, ...boxesIn(data.subarray(size))]
}
function at(data: Uint8Array, ...path: readonly string[]): Uint8Array {
  const [type, ...rest] = path
  const found = boxesIn(data).find((box) => box.type === type)
  if (found === undefined) throw new Error(`no ${type ?? 'box'}`)
  return rest.length === 0 ? found.body : at(found.body, ...rest)
}
const u32At = (data: Uint8Array, offset: number): number =>
  new DataView(data.buffer, data.byteOffset).getUint32(offset)

describe('codec records', () => {
  it('writes the H.264 record another muxer writes', () => {
    const record = codecRecordOf(h264)
    // It adds four optional bytes for the High profile; every decoder reads the record without them.
    expect(record?.entry).toBe('avc1')
    expect(hexOf(record?.record ?? new Uint8Array()).slice(8)).toBe(AVCC.slice(8, -8))
  })

  it('writes profile, tier and level of H.265 without the emulation bytes, and each set in full', () => {
    const record = codecRecordOf(h265)
    const hex = hexOf(record?.record ?? new Uint8Array())
    expect(record?.entry).toBe('hvc1')
    expect(hex.slice(16, 18 + HVCC_PROFILE.length)).toBe(`01${HVCC_PROFILE}`)
    for (const [type, set] of [
      ['a0', H265_VPS],
      ['a1', H265_SPS],
      ['a2', H265_PPS],
    ] as const) {
      expect(hex).toContain(`${type}0001${(set.length / 2).toString(16).padStart(4, '0')}${set}`)
    }
  })

  it('has no record without a set the decoder needs', () => {
    expect(codecRecordOf({ ...h264, parameterSets: [bytes(SPS)] })).toBeNull()
    expect(codecRecordOf({ ...h265, parameterSets: h265.parameterSets.slice(1) })).toBeNull()
    expect(videoInitSegment({ ...h264, parameterSets: [] })).toBeNull()
  })

  it('asks a media source with the exact string of the camera', () => {
    expect(videoMimeOf('avc1.64000b')).toBe('video/mp4; codecs="avc1.64000b"')
  })
})

describe('segments', () => {
  it('describes one track of the size and codec of the config', () => {
    const init = videoInitSegment(h264) ?? new Uint8Array()
    expect(boxesIn(init).map((box) => box.type)).toEqual(['ftyp', 'moov'])
    const entries = at(init, 'moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd').subarray(8)
    const entry = at(entries, 'avc1')
    expect([u32At(entry, 24) >>> 16, u32At(entry, 24) & 0xffff]).toEqual([320, 180])
    expect(hexOf(at(entry.subarray(78), 'avcC'))).toBe(AVCC.slice(16, -8))
    expect(u32At(at(init, 'moov', 'mvex', 'trex'), 4)).toBe(1)
  })

  it('puts one picture in a fragment, with its time, duration, size and what it depends on', () => {
    const payload = joinNalUnits([bytes('65aabbcc')])
    const sample = { atMs: 0x1_0000_0001, durationMs: 40, keyframe: true, payload }
    const fragment = videoFragment(7, sample)
    const [moof, mdat] = boxesIn(fragment)
    if (moof === undefined || mdat === undefined) throw new Error('two boxes expected')
    expect(hexOf(mdat.body)).toBe(hexOf(payload))
    expect(u32At(at(moof.body, 'mfhd'), 4)).toBe(7)
    const decodeTime = at(moof.body, 'traf', 'tfdt')
    expect([u32At(decodeTime, 4), u32At(decodeTime, 8)]).toEqual([1, 1])
    const run = at(moof.body, 'traf', 'trun')
    expect(u32At(run, 4)).toBe(1)
    // The offset leads from the start of the fragment to the first byte of the picture.
    expect(hexOf(fragment.subarray(u32At(run, 8)))).toBe(hexOf(payload))
    expect([u32At(run, 12), u32At(run, 16), u32At(run, 20)]).toEqual([40, 8, 0x02000000])
    const later = videoFragment(8, { ...sample, keyframe: false })
    const [laterMoof] = boxesIn(later)
    expect(u32At(at(laterMoof?.body ?? new Uint8Array(), 'traf', 'trun'), 20)).toBe(0x01010000)
  })
})

describe('sound', () => {
  // Written by another muxer for a 16 kHz tone: ITS decoder description, but for how many bits a
  // second there are, which nobody reads.
  const SPECIFIC = '140856e500'
  const aac: AudioConfig = {
    codec: 'aac',
    sampleRate: 16_000,
    channels: 1,
    codecString: 'mp4a.40.2',
    specificConfig: bytes(SPECIFIC),
  }

  it('describes one track that counts in samples', () => {
    const init = audioInitSegment(aac) ?? new Uint8Array()
    expect(boxesIn(init).map((box) => box.type)).toEqual(['ftyp', 'moov'])
    const media = at(init, 'moov', 'trak', 'mdia')
    expect(u32At(at(media, 'mdhd'), 12)).toBe(16_000)
    expect(String.fromCharCode(...at(media, 'hdlr').subarray(8, 12))).toBe('soun')
    expect(at(media, 'minf', 'smhd')).toHaveLength(8)
    const entry = at(at(media, 'minf', 'stbl', 'stsd').subarray(8), 'mp4a')
    expect([u32At(entry, 16) >>> 16, u32At(entry, 24) >>> 16]).toEqual([1, 16_000])
    expect(hexOf(at(entry.subarray(28), 'esds'))).toBe(
      `0000000003808080250000000480808017401500${'0000'.repeat(5)}0580808005${SPECIFIC}068080800102`,
    )
  })

  it('puts one frame in a fragment, at its sample', () => {
    const payload = bytes('21aabb')
    const fragment = audioFragment(3, { atSamples: 0x1_0000_0400, samples: 1024, payload })
    const [moof, mdat] = boxesIn(fragment)
    expect(hexOf(mdat?.body ?? new Uint8Array())).toBe('21aabb')
    const track = at(moof?.body ?? new Uint8Array(), 'traf')
    expect([u32At(at(track, 'tfdt'), 4), u32At(at(track, 'tfdt'), 8)]).toEqual([1, 0x400])
    expect([u32At(at(track, 'trun'), 12), u32At(at(track, 'trun'), 16)]).toEqual([1024, 3])
  })

  it('has no segment for a config whose frames cannot be counted', () => {
    expect(audioInitSegment({ ...aac, specificConfig: bytes('14') })).toBeNull()
  })

  it('asks a media source with the exact string of the camera', () => {
    expect(audioMimeOf('mp4a.40.2')).toBe('audio/mp4; codecs="mp4a.40.2"')
  })
})
