import { describe, expect, it } from 'vitest'
import { FILL_MAX_MS, FILL_S, RecordedPlayhead } from '../recorded-playhead'
import type { PlayRange } from '../steering'
import { SinkTimeline } from '../timeline'

const range = (start: number, end: number): PlayRange => ({ start, end })
const step = (
  playhead: RecordedPlayhead,
  at: number,
  ranges: readonly PlayRange[],
  now = 0,
  isSeeking = false,
) => playhead.step({ at, ranges, isSeeking, now })

/** At a picture at 1 s, playing, with so much after it. */
const playing = (until: number): RecordedPlayhead => {
  const playhead = new RecordedPlayhead()
  playhead.plays(true)
  playhead.goesTo({ atS: 1, joins: 'now' })
  step(playhead, 0, [range(1, until)])
  return playhead
}

describe('the playhead of a recording', () => {
  it('leaves what is shown alone until the picture that was asked for is here', () => {
    const playhead = new RecordedPlayhead()
    playhead.plays(true)
    playhead.goesTo({ atS: 5, joins: 'now' })
    expect(step(playhead, 1, [range(0, 2)])).toEqual({ seekTo: null, runs: null, againInMs: null })
    expect(step(playhead, 1, [range(0, 2), range(5, 5.1)]).seekTo).toBe(5)
  })

  it('goes to the newest one that is here, and not back to an older one', () => {
    const playhead = new RecordedPlayhead()
    for (const atS of [3, 4, 5]) playhead.goesTo({ atS, joins: 'now' })
    expect(step(playhead, 0, [range(3, 3.1), range(4, 4.1)]).seekTo).toBe(4)
    expect(step(playhead, 4, [range(3, 3.1), range(4, 4.1)]).seekTo).toBeNull()
    expect(step(playhead, 4, [range(3, 3.1), range(4, 4.1), range(5, 5.1)]).seekTo).toBe(5)
  })

  it('arrives before it is sent on: a finger that never rests still sees pictures', () => {
    const playhead = new RecordedPlayhead()
    playhead.goesTo({ atS: 3, joins: 'now' })
    expect(step(playhead, 0, [range(3, 3.1)], 0, true).seekTo).toBeNull()
    expect(step(playhead, 0, [range(3, 3.1)], 0, false).seekTo).toBe(3)
  })

  it('collects a little before it plays, and no longer than that', () => {
    expect(step(playing(1.1), 1, [range(1, 1.1)]).runs).toBe(false)
    expect(step(playing(1 + FILL_S), 1, [range(1, 1 + FILL_S)]).runs).toBe(true)
    expect(step(playing(1.1), 1, [range(1, 1.1)], FILL_MAX_MS).runs).toBe(true)
  })

  it('plays the little there is when nothing follows it', () => {
    const playhead = playing(1.1)
    playhead.ends()
    expect(step(playhead, 1, [range(1, 1.1)]).runs).toBe(true)
    expect(playhead.shouldMove).toBe(false)
  })

  it('collects again after it ran dry', () => {
    const playhead = playing(2)
    expect(step(playhead, 1, [range(1, 2)]).runs).toBe(true)
    expect(step(playhead, 1.99, [range(1, 2)], 1_000).runs).toBe(false)
    expect(step(playhead, 1.99, [range(1, 2.1)], 1_100).runs).toBe(false)
    expect(step(playhead, 1.99, [range(1, 2.4)], 1_200).runs).toBe(true)
  })

  it('plays what is here before a part that joins it, and then goes over the hole', () => {
    const playhead = playing(2)
    step(playhead, 1, [range(1, 2)])
    playhead.goesTo({ atS: 3, joins: 'after' })
    const ranges = [range(1, 2), range(3, 4)]
    expect(step(playhead, 1.5, ranges)).toEqual({ seekTo: null, runs: true, againInMs: 480 })
    expect(step(playhead, 1.99, ranges).seekTo).toBe(3)
  })

  // A browser stops within the last picture, up to its whole length before the end.
  it('goes over the hole also when the element stops before the end', () => {
    const playhead = playing(2)
    step(playhead, 1, [range(1, 2)])
    playhead.goesTo({ atS: 3, joins: 'after' })
    const ranges = [range(1, 2), range(3, 4)]
    expect(step(playhead, 1.96, ranges, 1_000).seekTo).toBeNull()
    expect(step(playhead, 1.96, ranges, 1_100).seekTo).toBeNull()
    expect(step(playhead, 1.96, ranges, 1_141).seekTo).toBe(3)
  })

  it('does not leave out what is only slow to start, or was not to play', () => {
    const playhead = playing(2)
    step(playhead, 1, [range(1, 2)])
    playhead.goesTo({ atS: 3, joins: 'after' })
    const ranges = [range(1, 2), range(3, 4)]
    step(playhead, 1.2, ranges, 1_000)
    expect(step(playhead, 1.2, ranges, 1_800).seekTo).toBeNull()
    expect(step(playhead, 1.5, ranges, 2_300).seekTo).toBeNull()
    expect(step(playhead, 1.5, ranges, 2_800).seekTo).toBeNull()
  })

  it('does not wait for that while it stands', () => {
    const playhead = playing(2)
    playhead.plays(false)
    playhead.goesTo({ atS: 3, joins: 'after' })
    expect(step(playhead, 1.5, [range(1, 2), range(3, 4)]).seekTo).toBe(3)
  })

  it('should move only while it plays, has its picture, and more follows', () => {
    const playhead = playing(2)
    expect(playhead.shouldMove).toBe(true)
    playhead.goesTo({ atS: 9, joins: 'now' })
    expect(playhead.shouldMove).toBe(false)
    const paused = playing(2)
    paused.plays(false)
    expect(paused.shouldMove).toBe(false)
  })
})

describe('the place of recorded pictures', () => {
  const part = { feed: 1 }
  const at = (timeMs: number, role: 'burst' | 'still' | 'play') =>
    ({ part, timeMs, capturedAtMs: null, role }) as const

  it('gives those for the decoder no time, and keeps the others exact', () => {
    const timeline = new SinkTimeline()
    timeline.leavesHole()
    expect(timeline.place(at(0, 'burst'))).toEqual({ startMs: 1_000, durationMs: 1 })
    expect(timeline.place(at(40, 'burst'))).toEqual({ startMs: 1_001, durationMs: 1 })
    expect(timeline.place(at(80, 'play')).durationMs).toBe(40)
    // Longer than a live picture may be: a camera that was slow for a moment.
    expect(timeline.place(at(780, 'play')).durationMs).toBe(700)
  })

  it('begins every part after a hole, so nothing plays into it', () => {
    const timeline = new SinkTimeline()
    const { startMs, durationMs } = timeline.place({ part, timeMs: 0, capturedAtMs: null })
    timeline.leavesHole()
    const next = timeline.place(at(0, 'still'))
    expect(next.startMs - startMs - durationMs).toBe(1_000)
  })
})
