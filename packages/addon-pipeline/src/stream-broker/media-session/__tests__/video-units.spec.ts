import { decodeVideoConfig, splitNalUnits, withoutReordering } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { cameraPictures, UNSTATED } from '../../__tests__/fixtures/gop-stream.js'
import { nalsOfPicture, type VideoUnit, VideoUnits, type VideoUnitResult } from '../video-units.js'
import { OTHER_PPS, PARAMETER_SETS, pictureOf } from './fixtures/synthetic-camera.js'

const [SPS, PPS] = PARAMETER_SETS

const unitOf = (result: VideoUnitResult): VideoUnit => {
  if (!result.ok) throw new Error(result.reason)
  return result.unit
}
const nalsIn = (unit: VideoUnit): readonly Uint8Array[] => {
  const split = splitNalUnits(unit.payload)
  if (!split.ok) throw new Error(split.reason)
  return split.value
}
const configIn = (unit: VideoUnit) => {
  const config = decodeVideoConfig(unit.config)
  if (!config.ok) throw new Error(config.reason)
  return config.value
}

describe('a picture as it goes on the wire', () => {
  it.each([
    [UNSTATED, 'h264', 160, 96, /^avc1\.64[0-9a-f]{2}0b$/, 2],
    ['intra-refresh.h264', 'h264', 320, 180, /^avc1\.64[0-9a-f]{2}0c$/, 2],
    ['closed-gop-multi-slice.h265', 'h265', 320, 240, /^hvc1\.1\.6\.L60\.90$/, 3],
  ] as const)('%s: exact codec, size and sets', (name, codec, width, height, string, sets) => {
    const [first] = cameraPictures(name, { codec })
    const config = configIn(unitOf(new VideoUnits(codec, vi.fn()).take(first!.annexB, true)))
    expect(config).toMatchObject({ codec, width, height })
    expect(config.codecString).toMatch(string)
    expect(config.parameterSets).toHaveLength(sets)
  })

  it('the config says "no reordering", and no picture of a real camera says otherwise after it', () => {
    const units = new VideoUnits('h264', vi.fn())
    const pictures = cameraPictures(UNSTATED).map(({ annexB, keyframe }) =>
      unitOf(units.take(annexB, keyframe)),
    )
    const sets = configIn(pictures[0]!).parameterSets
    expect(withoutReordering('h264', sets[0]!)).toMatchObject({ value: { action: 'unchanged' } })
    expect(Buffer.from(sets[0]!).equals(SPS!)).toBe(false)
    const types = new Set(pictures.flatMap((unit) => nalsIn(unit).map((nal) => nal[0]! & 0x1f)))
    expect([...types].filter((type) => type === 7 || type === 8)).toEqual([])
    expect(new Set(pictures.map((unit) => unit.config)).size).toBe(1)
  })

  it('a set that changes at a keyframe makes a new config', () => {
    const units = new VideoUnits('h264', vi.fn())
    const before = unitOf(units.take(pictureOf(true, 50), true))
    const after = unitOf(units.take(pictureOf(true, 50, [SPS!, OTHER_PPS]), true))
    expect(after.config).not.toBe(before.config)
    expect(Buffer.from(configIn(after).parameterSets[1]!).equals(OTHER_PPS)).toBe(true)
  })

  it('a set that comes between two keyframes stays in its picture, saying "no reordering" too', () => {
    const units = new VideoUnits('h264', vi.fn())
    const first = unitOf(units.take(pictureOf(true, 50), true))
    const otherSps = Buffer.from(SPS!)
    otherSps[3] = 0x0c
    const slice = pictureOf(false, 50)
    const picture = Buffer.concat([pictureOf(true, 8, [otherSps, PPS!]).subarray(0, -12), slice])
    const unit = unitOf(units.take(picture, false))
    expect(unit.config).toBe(first.config)
    const kept = nalsIn(unit).filter((nal) => [7, 8].includes(nal[0]! & 0x1f))
    expect(kept).toHaveLength(1)
    expect(withoutReordering('h264', kept[0]!)).toMatchObject({ value: { action: 'unchanged' } })
  })

  it('a set that cannot be rewritten is sent as it is, and named', () => {
    const named = vi.fn()
    // The stop bit is gone: size and codec can be read, the end of the set cannot.
    const broken = Buffer.concat([SPS!, Buffer.from([0x12, 0x34])])
    const unit = unitOf(
      new VideoUnits('h264', named).take(pictureOf(true, 50, [broken, PPS!]), true),
    )
    expect(named).toHaveBeenCalledTimes(1)
    expect(Buffer.from(configIn(unit).parameterSets[0]!).equals(broken)).toBe(true)
  })

  it('refuses by name what it cannot send', () => {
    const units = new VideoUnits('h264', vi.fn())
    expect(units.take(pictureOf(true, 50, []), true)).toEqual({
      ok: false,
      reason: 'no-parameter-sets',
    })
    expect(units.take(pictureOf(true, 50, [SPS!.subarray(0, 5), PPS!]), true)).toEqual({
      ok: false,
      reason: 'unreadable-parameter-set',
    })
    expect(units.take(pictureOf(true, 5 * 1024 * 1024), true)).toEqual({
      ok: false,
      reason: 'too-big',
    })
    expect(units.take(Buffer.alloc(0), true)).toEqual({ ok: false, reason: 'empty' })
  })

  it('splits with short and long start codes, and leaves the zeros between them out', () => {
    const bytes = Buffer.from([0, 0, 0, 1, 9, 16, 0, 0, 0, 1, 65, 7, 0, 0, 1, 66])
    expect(nalsOfPicture(bytes).map((nal) => [...nal])).toEqual([[9, 16], [65, 7], [66]])
  })
})
