import { describe, expect, it } from 'vitest'
import {
  cueAt,
  parseTrickplayVtt,
  parseVttTime,
  scrubPositionMs,
  spritePath,
  tileRect,
} from '../media-trickplay.js'

const VTT = `WEBVTT

00:00:00.000 --> 00:00:10.000
sprite-0.jpg#xywh=0,0,320,180

00:00:10.000 --> 00:00:20.000
sprite-0.jpg#xywh=320,0,320,180

00:00:20.000 --> 00:00:30.000
sprite-1.jpg#xywh=0,0,320,180

garbage --> nope
sprite-9.jpg#xywh=1,2
`

describe('parseVttTime', () => {
  it('reads hours, minutes and millis', () => {
    expect(parseVttTime('01:02:03.500')).toBe(3_723_500)
    expect(parseVttTime('02:03.5')).toBe(123_500)
    expect(parseVttTime('nope')).toBeNull()
  })
})

describe('parseTrickplayVtt', () => {
  const cues = parseTrickplayVtt(VTT)
  it('reads each cue and skips malformed blocks', () => {
    expect(cues).toHaveLength(3)
    expect(cues[1]).toEqual({
      startMs: 10_000,
      endMs: 20_000,
      sprite: 'sprite-0.jpg',
      x: 320,
      y: 0,
      width: 320,
      height: 180,
    })
  })
  it('finds the cue under a position, the last one past the end', () => {
    expect(cueAt(cues, 0)?.startMs).toBe(0)
    expect(cueAt(cues, 9_999)?.startMs).toBe(0)
    expect(cueAt(cues, 10_000)?.startMs).toBe(10_000)
    expect(cueAt(cues, 25_000)?.sprite).toBe('sprite-1.jpg')
    expect(cueAt(cues, 999_999)?.startMs).toBe(20_000)
    expect(cueAt([], 5)).toBeNull()
  })
  it('places a tile in its sheet at the display scale', () => {
    const cue = cues[1]
    if (cue === undefined) throw new Error('no cue')
    expect(tileRect(cue, cues, 160)).toEqual({
      width: 160,
      height: 90,
      sheetWidth: 320,
      sheetHeight: 90,
      left: -160,
      top: 0,
    })
  })
})

describe('spritePath', () => {
  it('resolves beside the index', () => {
    expect(spritePath('/addon/media-library/trickplay/i1/index.vtt', 'sprite-2.jpg')).toBe(
      '/addon/media-library/trickplay/i1/sprite-2.jpg',
    )
    expect(spritePath('/a/index.vtt', '/abs/sprite.jpg')).toBe('/abs/sprite.jpg')
  })
})

describe('scrubPositionMs', () => {
  it('maps and clamps a touch', () => {
    expect(scrubPositionMs(50, 200, 1_000)).toBe(250)
    expect(scrubPositionMs(-10, 200, 1_000)).toBe(0)
    expect(scrubPositionMs(900, 200, 1_000)).toBe(1_000)
    expect(scrubPositionMs(5, 0, 1_000)).toBe(0)
  })
})
