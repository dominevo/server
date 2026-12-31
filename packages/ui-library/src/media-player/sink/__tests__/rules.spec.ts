import { describe, expect, it } from 'vitest'
import { STEADY_MS } from '../../connection'
import { DecoderAnswers, findMediaSource } from '../media-source'
import { HOLD_MAX_MS, HOLD_RATE, PictureHold } from '../picture-hold'
import { StallWatch } from '../stalls'
import { LIVE_TARGET_S, steer, type SteeringInput } from '../steering'
import { type PictureOrigin, SinkTimeline } from '../timeline'

const live: SteeringInput = {
  at: 9.75,
  ranges: [{ start: 0, end: 10 }],
  phase: 'live',
  takeoverAt: null,
  targetS: LIVE_TARGET_S,
}

describe('a picture that is held back for its sound', () => {
  const later = (hold: PictureHold, lagS: number): readonly number[] => {
    const rates: number[] = []
    for (let now = 0; now < 5_000; now += 100) rates.push(hold.rate(now, lagS))
    return rates
  }

  it('plays slower until it is so much later, and once for each wish', () => {
    const hold = new PictureHold()
    hold.moreBy(50, 0.25)
    hold.moreBy(50, 0.25)
    expect(hold.targetS).toBeCloseTo(0.3)
    expect(later(hold, 0.25).filter((rate) => rate === HOLD_RATE)).toHaveLength(10)
  })

  it('goes no further than it may, wherever it is', () => {
    const hold = new PictureHold()
    hold.moreBy(900, 0.25)
    expect(hold.targetS).toBeCloseTo((250 + HOLD_MAX_MS) / 1000)
    expect(later(hold, 0.25).filter((rate) => rate === HOLD_RATE)).toHaveLength(30)
    const there = new PictureHold()
    there.moreBy(100, 0.4)
    expect(later(there, 0.4)).not.toContain(HOLD_RATE)
  })

  it('is as live as before once it is let go', () => {
    const hold = new PictureHold()
    hold.moreBy(100, 0.25)
    hold.letGo()
    expect(hold.targetS).toBe(LIVE_TARGET_S)
    expect(hold.rate(0, 0.35)).toBeGreaterThan(1)
    expect(hold.rate(100, 0.25)).toBe(1)
    expect(hold.rate(200, 0.35)).toBe(1)
  })

  it.each([
    // The usual catching up stops there.
    ['many pictures come at once meanwhile', 0.25, 0.45, 0.6],
    ['it was asked for while hardly any were there', 0.02, 0.23, 0.41],
  ])('is never slower and faster by turns, nor too late: %s', (_name, startS, extraS, endS) => {
    const hold = new PictureHold()
    hold.moreBy(HOLD_MAX_MS, startS)
    const rates: number[] = []
    let lagS = startS
    for (let now = 0; now < 30_000; now += 40) {
      if (now === 400) lagS += extraS
      const steered = steer({ ...live, at: 10 - lagS, targetS: hold.targetS }).rate
      if (steered !== 1) hold.interrupted()
      const rate = steered === 1 ? hold.rate(now, lagS) : steered
      if (rate !== rates.at(-1)) rates.push(rate)
      lagS += (1 - rate) * 0.04
    }
    expect(rates.length).toBeLessThanOrEqual(5)
    expect(lagS).toBeLessThanOrEqual(endS)
  })
})

describe('where the playhead belongs', () => {
  it('is further behind where sound needs it', () => {
    expect(steer({ ...live, phase: 'caught-up', at: 5, targetS: 0.4 }).seekTo).toBeCloseTo(9.6)
    expect(steer({ ...live, at: 9.45, targetS: 0.4 }).rate).toBe(1)
  })

  const stay = { seekTo: null, rate: 1, trimBefore: null }
  it.each<[string, Partial<SteeringInput>, Partial<ReturnType<typeof steer>>]>([
    ['nothing is buffered', { ranges: [] }, stay],
    ['it is where it belongs', {}, stay],
    ['a little behind: faster, no jump', { at: 9.5 }, { ...stay, rate: 1.08 }],
    ['far behind: a jump', { at: 8.4 }, { seekTo: 9.75, rate: 1 }],
    ['the first picture is not drawn: nothing is skipped', { at: 0, phase: 'opening' }, stay],
    [
      'the start is not at zero',
      { at: 0, phase: 'opening', ranges: [{ start: 3, end: 4 }] },
      { seekTo: 3 },
    ],
    ['the pictures up to now are arriving', { at: 0, phase: 'catching-up' }, stay],
    ['they are all here: a jump, once', { at: 9.5, phase: 'caught-up' }, { seekTo: 9.75 }],
    [
      'the browser threw away what was watched',
      { at: 2, ranges: [{ start: 9, end: 10 }] },
      { seekTo: 9.75 },
    ],
    ['another stream takes over', { at: 5, takeoverAt: 8 }, { seekTo: 9.75 }],
    ['it has one picture so far', { at: 5, takeoverAt: 9.9 }, { seekTo: 9.9 }],
    ['the playhead is there already', { at: 9.95, takeoverAt: 9.9 }, stay],
    [
      'much is behind',
      { at: 29.75, ranges: [{ start: 0, end: 30 }] },
      { seekTo: null, trimBefore: 19.75 },
    ],
  ])('%s', (_name, input, expected) => {
    expect(steer({ ...live, ...input })).toMatchObject(expected)
  })
})

describe('the timeline', () => {
  const part = { feed: 1 }
  const of = (timeMs: number): PictureOrigin => ({ part, timeMs, capturedAtMs: null })
  it('puts picture after picture without a hole, and never drifts', () => {
    const timeline = new SinkTimeline()
    const times = [0, 40, 95, 120, 160, 260, 300]
    const placed = times.map((timeMs) => timeline.place(of(timeMs)))
    placed.slice(1).forEach((picture, index) => {
      const before = placed[index]
      expect(picture.startMs).toBe((before?.startMs ?? 0) + (before?.durationMs ?? 0))
    })
    expect(timeline.nextMs - (placed[0]?.durationMs ?? 0)).toBe(300)
  })
  it('does not make up for a silence, but keeps the pace of a slow camera', () => {
    const quick = new SinkTimeline()
    for (const at of [0, 40, 80]) quick.place(of(at))
    expect(quick.place(of(5_080)).durationMs).toBe(200)
    const slow = new SinkTimeline()
    for (let at = 0; at < 20_000; at += 500) slow.place(of(at))
    expect(slow.place(of(20_000)).durationMs).toBe(500)
  })
  it('knows the picture under a media time, and which stream it is of', () => {
    const timeline = new SinkTimeline()
    const other = { feed: 2 }
    timeline.place({ part, timeMs: 0, capturedAtMs: 1_000 })
    const next = timeline.place({ part: other, timeMs: 9_000, capturedAtMs: 1_040 })
    expect(timeline.originAt(0.01)).toEqual({ part, timeMs: 0, capturedAtMs: 1_000 })
    expect(timeline.originAt(next.startMs / 1000 - 0.0005)).toEqual({
      part: other,
      timeMs: 9_000,
      capturedAtMs: 1_040,
    })
    expect(timeline.originAt(-1)).toBeNull()
    // Between two pictures the time of the stream goes on.
    expect(timeline.timeAt(0.02)).toEqual({ part, timeMs: 20 })
    expect(timeline.timeAt(next.startMs / 1000 + 0.03)?.timeMs).toBeCloseTo(9_030)
  })
})

describe('stalls', () => {
  it('tells of a standing picture as new once, then for how long, and again after it moved', () => {
    const watch = new StallWatch()
    expect(watch.check(5_000, 40)).toBeNull()
    watch.shown(0)
    expect([1_000, 1_001, 2_000].map((at) => watch.check(at, 40))).toEqual([
      null,
      { forMs: 1_001, isNew: true },
      { forMs: 2_000, isNew: false },
    ])
    watch.shown(2_100)
    expect(watch.check(3_200, 40)).toEqual({ forMs: 1_100, isNew: true })
  })
  it('gives a slow camera its time, and a page that was away a new start', () => {
    const watch = new StallWatch()
    watch.shown(0)
    expect(watch.check(1_400, 500)).toBeNull()
    watch.excuse(60_000)
    expect(watch.check(60_900, 40)).toBeNull()
  })
})

describe('the media source of the browser', () => {
  class Found {
    static isTypeSupported = (mime: string): boolean => mime.includes('avc1')
  }
  it('takes the managed one first, the plain one where there is no other, or none', () => {
    expect(findMediaSource({ ManagedMediaSource: Found, MediaSource: Found })?.api).toBe('managed')
    expect(findMediaSource({ MediaSource: Found })?.api).toBe('plain')
    expect(findMediaSource({})).toBeNull()
  })
  it('remembers each answer, and that a decoder did not keep its word', () => {
    const answers = new DecoderAnswers((mime) => mime.includes('avc1'))
    expect(answers.accept).toEqual({ yes: [], no: [] })
    expect([answers.ask('avc1.64000b'), answers.ask('hvc1.1.6.L93.90')]).toEqual([true, false])
    expect(answers.accept).toEqual({ yes: ['avc1.64000b'], no: ['hvc1.1.6.L93.90'] })
    // The word of the device stands.
    expect(answers.forgive('hvc1.1.6.L93.90') || answers.forgive(undefined)).toBe(false)
    answers.failed('avc1.64000b')
    expect(answers.ask('avc1.64000b')).toBe(false)
    expect(answers.forgive('avc1.64000b')).toBe(true)
    expect(answers.ask('avc1.64000b')).toBe(true)
    answers.failed('avc1.64000b')
    expect(answers.forgive(undefined)).toBe(true)
    for (let index = 0; index < 60; index += 1) answers.ask(`avc1.${index}`)
    expect(answers.accept.yes).toHaveLength(32)
  })

  describe('that broke after a picture', () => {
    const codec = 'avc1.64000b'
    const asked = (): { answers: DecoderAnswers; passes: (ms: number) => void } => {
      let now = 0
      const answers = new DecoderAnswers(
        () => true,
        () => now,
      )
      answers.ask(codec)
      return { answers, passes: (ms) => void (now += ms) }
    }

    it('is marked when each new player draws one and breaks again', () => {
      const { answers, passes } = asked()
      answers.played(codec)
      answers.failed(codec)
      expect(answers.accept.no).toEqual([])
      passes(40_000)
      answers.played(codec)
      answers.failed(codec)
      expect(answers.accept.no).toEqual([codec])
    })

    it('is not marked when it played for a steady stretch in between', () => {
      const { answers, passes } = asked()
      answers.played(codec)
      answers.failed(codec)
      for (let pictures = 0; pictures < 4; pictures += 1) {
        answers.played(codec)
        passes(STEADY_MS / 3)
      }
      answers.failed(codec)
      expect(answers.accept.no).toEqual([])
    })

    it('is not marked for one failure after it played long', () => {
      const { answers, passes } = asked()
      answers.played(codec)
      passes(10 * STEADY_MS)
      answers.played(codec)
      answers.failed(codec)
      expect(answers.accept.no).toEqual([])
    })
  })
})
