/**
 * The receiving end of a test of the live protocol.
 *
 * Disarm (each was run): lateness against the first arrival -> "the first one was the late one"; no look
 * at the end -> "stands at the end"; the run not read -> "another run"; other streams counted -> "of its
 * stream only".
 *
 * Red on the code before each of these held: the best of a run carried into the next -> "out of the next
 * one"; catch-up pictures and stills counted -> "decoded and not shown"; nothing stands once the stream
 * ended, and a goodbye not read -> "until the stream ended"; 0 for what never came -> "could not
 * measure"; the smallest step as the usual one -> "one short step"; 1024 entries of its own -> "room in
 * its timeline".
 * A stream number asked of a meter that was given none -> "whichever stream"; the sound read from the
 * pictures -> "the sound it brought".
 * The sound told of from the other connection not read -> "came by the other connection"; the clock of the
 * stream before kept -> "another stream on the same connection". An answer without `sound` refused ->
 * "a hub that says nothing of the sound's travel".
 */
import { describe, expect, it } from 'vitest'
import type { MediaHeader } from '../header.js'
import { LiveReceivingSideSchema, LiveTestReportSchema } from '../live-test-report.js'
import { ReceivingMeter } from '../receiving-meter.js'

const header = (
  kind: MediaHeader['kind'],
  timeMs: number,
  more: Partial<MediaHeader> = {},
): MediaHeader => ({
  kind,
  flags: { keyframe: false, more: false, burst: false, still: false, discontinuity: false },
  seq: 0,
  timeMs,
  ptsMinusDtsMs: 0,
  epoch: 1,
  run: 1,
  stream: 1,
  ...more,
})
const key = { keyframe: true, more: false, burst: false, still: false, discontinuity: false }

/** Pictures every 40 ms, each `lateMs(n)` after its time. */
function watched(count: number, lateMs: (picture: number) => number = () => 0): ReceivingMeter {
  const meter = new ReceivingMeter(1)
  for (let picture = 0; picture < count; picture += 1) {
    const flags = picture % 25 === 0 ? key : undefined
    const more = flags === undefined ? {} : { flags }
    meter.media(
      header('video-unit', 9_000 + picture * 40, more),
      5_000,
      100 + picture * 40 + lateMs(picture),
    )
  }
  return meter
}

describe('the receiving end of a test', () => {
  it('counts what arrived, and gives a report the schema takes', () => {
    const meter = watched(100)
    meter.text({ t: 'drop', stream: 1, pictures: 3, durationMs: 120 }, 500)
    const report = meter.report(100 + 99 * 40)
    expect(LiveReceivingSideSchema.parse(report)).toEqual(report)
    expect(report).toMatchObject({
      firstPictureMs: 100,
      pictures: 100,
      keyframes: 4,
      runs: 1,
      catchUp: 0,
      leftOut: 3,
      stoodStill: 0,
      pictureKbps: Math.round((100 * 5_000 * 8) / (99 * 40)),
      pictureLateness: { medianMs: 0, p95Ms: 0, maxMs: 0 },
    })
  })

  it('measures lateness against the best of the run: the first one was the late one', () => {
    const report = watched(100, (picture) =>
      picture === 0 ? 200 : picture % 10 === 0 ? 80 : 0,
    ).report(5_000)
    expect(report.pictureLateness).toEqual({ medianMs: 0, p95Ms: 80, maxMs: 200 })
  })

  it('counts a picture that stood, also one that stands at the end', () => {
    const meter = watched(50, (picture) => (picture >= 25 ? 900 : 0))
    expect(meter.report(100 + 49 * 40 + 900)).toMatchObject({
      stoodStill: 1,
      stoodStillLongestMs: 940,
    })
    expect(meter.report(100 + 49 * 40 + 900 + 3_000)).toMatchObject({
      stoodStill: 2,
      stoodStillLongestMs: 3_000,
    })
    expect(meter.timeline.map(({ what, detail }) => `${what} ${String(detail)}`)).toEqual([
      'stood still 940 ms',
    ])
  })

  it('takes another run for another clock, and says how many there were', () => {
    const meter = watched(50)
    // The source was dialled again: its times begin anew, far from the ones before.
    for (let picture = 0; picture < 50; picture += 1) {
      meter.media(header('video-unit', picture * 40, { run: 2 }), 5_000, 2_100 + picture * 40)
    }
    expect(meter.report(4_100)).toMatchObject({
      runs: 2,
      pictures: 100,
      pictureLateness: { medianMs: 0, p95Ms: 0, maxMs: 0 },
    })
  })

  it('finds the holes in the sound, and how much is missing', () => {
    const meter = new ReceivingMeter(1)
    const frames = Array.from({ length: 100 }, (_, frame) => frame).filter(
      (frame) => frame !== 40 && (frame < 60 || frame >= 70),
    )
    for (const frame of frames) meter.media(header('audio-frame', frame * 64), 250, frame * 64 + 30)
    expect(meter.report(7_000)).toMatchObject({
      soundFrames: 89,
      soundHoles: 2,
      soundMissingMs: 64 + 10 * 64,
      soundLateness: { medianMs: 0, p95Ms: 0, maxMs: 0 },
    })
  })

  it('keeps each change of what is served, and the end, of its stream only', () => {
    const meter = new ReceivingMeter(1)
    const served = { profiles: ['high' as const, 'low' as const], codecPath: 'as-is' as const }
    const facts = { audio: true, talk: false, recorded: false }
    const low = {
      served: 'low' as const,
      reduced: null,
      auto: { step: 'low' as const, why: 'start' as const },
    }
    meter.text({ t: 'opened', stream: 2, ...served, ...facts, ...low }, 10)
    meter.text({ t: 'opened', stream: 1, ...served, ...facts, ...low }, 120)
    meter.media(header('video-unit', 0, { stream: 2 }), 5_000, 130)
    meter.text(
      {
        t: 'profile',
        stream: 1,
        codecPath: 'as-is',
        served: 'high',
        reduced: null,
        auto: { step: 'high', why: 'link-proven' },
      },
      4_000,
    )
    meter.text({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false }, 9_000)
    expect(meter.report(20_000)).toMatchObject({
      openedMs: 120,
      pictures: 0,
      steps: [
        { atMs: 120, served: 'low', reduced: null, why: 'start' },
        { atMs: 4_000, served: 'high', reduced: null, why: 'link-proven' },
      ],
      ended: 'source-lost',
    })
  })

  it('keeps the lateness of a run out of the next one', () => {
    // The first picture of the first run came 200 ms late: the best of that run is 200 ms earlier.
    const meter = watched(50, (picture) => (picture === 0 ? 200 : 0))
    for (let picture = 0; picture < 50; picture += 1) {
      meter.media(header('video-unit', picture * 40, { run: 2 }), 5_000, 2_400 + picture * 40)
    }
    expect(meter.report(4_400).pictureLateness).toEqual({ medianMs: 0, p95Ms: 0, maxMs: 200 })
  })

  it('leaves what is decoded and not shown out of lateness, count and rate', () => {
    const meter = new ReceivingMeter(1)
    const caughtUp = { ...key, keyframe: false, burst: true }
    // The start of an attach: five pictures of 200 ms in one go, then one every 40 ms.
    for (let picture = 0; picture < 5; picture += 1) {
      const flags = picture === 0 ? { ...key, burst: true } : caughtUp
      meter.media(header('video-unit', 9_000 + picture * 40, { flags }), 50_000, 100)
    }
    for (let picture = 5; picture < 55; picture += 1) {
      meter.media(header('video-unit', 9_000 + picture * 40), 5_000, 100 + (picture - 4) * 40)
    }
    meter.media(header('video-unit', 0, { flags: { ...key, still: true } }), 90_000, 2_200)
    expect(meter.report(2_200)).toMatchObject({
      firstPictureMs: 100,
      pictures: 50,
      catchUp: 6,
      keyframes: 2,
      stoodStill: 0,
      pictureKbps: Math.round((50 * 5_000 * 8) / (49 * 40)),
      pictureLateness: { medianMs: 0, p95Ms: 0, maxMs: 0 },
    })
  })

  it('counts a picture that stood until the stream ended, and one that stood until the goodbye', () => {
    const ended = watched(25)
    ended.text(
      { t: 'ended', stream: 1, reason: 'source-lost', fallback: false },
      100 + 24 * 40 + 3_000,
    )
    expect(ended.report(60_000)).toMatchObject({ stoodStill: 1, stoodStillLongestMs: 3_000 })

    const left = watched(25)
    left.text({ t: 'bye', reason: 'peer-stalled' }, 100 + 24 * 40 + 10_000)
    const report = left.report(60_000)
    expect(report).toMatchObject({
      ended: 'peer-stalled',
      stoodStill: 1,
      stoodStillLongestMs: 10_000,
    })
    expect(left.timeline.at(-1)).toMatchObject({ what: 'bye', detail: 'peer-stalled' })
  })

  it('says of what it could not measure that it did not', () => {
    const silent = watched(10).report(500)
    expect(silent).toMatchObject({ stoodStill: 0, soundHoles: null, soundMissingMs: null })
    const blind = new ReceivingMeter(1)
    blind.media(header('audio-frame', 0), 250, 30)
    blind.media(header('audio-frame', 64), 250, 94)
    const report = blind.report(20_000)
    expect(report).toMatchObject({
      stoodStill: null,
      stoodStillLongestMs: null,
      soundHoles: 0,
      soundMissingMs: 0,
    })
    expect(LiveReceivingSideSchema.parse(report)).toEqual(report)
  })

  it('takes the usual step of the sound for its length: one short step makes no holes', () => {
    const meter = new ReceivingMeter(1)
    // One frame is stamped 63 ms early, so the step behind it is 1 ms and the next 127 ms.
    const timeOf = (frame: number): number => frame * 64 - (frame === 30 ? 63 : 0)
    for (let frame = 0; frame < 100; frame += 1) {
      if (frame !== 70) meter.media(header('audio-frame', timeOf(frame)), 250, frame * 64 + 30)
    }
    expect(meter.report(7_000)).toMatchObject({
      soundFrames: 99,
      soundHoles: 2,
      soundMissingMs: 63 + 64,
    })
  })

  it('leaves room in its timeline for the last word of the hub', () => {
    const meter = watched(2)
    for (let told = 0; told < 3_000; told += 1) {
      meter.text({ t: 'drop', stream: 1, pictures: 1, durationMs: 40 }, 200 + told)
    }
    const report = {
      scenario: { watch: 'live-low', audio: false, durationMs: 10_000, line: { kind: 'as-is' } },
      followedMs: 10_000,
      receiving: meter.report(10_000),
      hub: null,
      sound: null,
      timeline: [...meter.timeline, { atMs: 10_000, side: 'hub', what: 'ended', detail: null }],
    }
    expect(LiveTestReportSchema.safeParse(report).success).toBe(true)
  })

  it('follows whichever stream the connection carries where it was given no number', () => {
    const meter = new ReceivingMeter(null)
    for (let frame = 0; frame < 10; frame += 1) {
      const stream = frame < 5 ? 1 : 2
      meter.media(header('audio-frame', 500 + frame * 64, { stream, run: stream }), 250, frame * 64)
    }
    meter.text({ t: 'ended', stream: 2, reason: 'source-lost', fallback: false }, 700)
    expect(meter.report(700)).toMatchObject({ soundFrames: 10, runs: 2, ended: 'source-lost' })
    const one = new ReceivingMeter(1)
    one.media(header('audio-frame', 500, { stream: 2 }), 250, 0)
    expect(one.report(100).soundFrames).toBe(0)
  })

  it('says of the sound it brought what its report says: frames, holes and lateness', () => {
    const meter = watched(50, () => 400)
    for (let frame = 0; frame < 20; frame += 1) {
      // One frame is missing, and every fourth comes 30 ms late.
      if (frame === 9) continue
      meter.media(
        header('audio-frame', 500 + frame * 64),
        250,
        frame * 64 + (frame % 4 === 0 ? 30 : 0),
      )
    }
    const { soundCarried } = meter
    expect(soundCarried).toEqual({
      frames: 19,
      holes: 1,
      missingMs: 64,
      lateness: { medianMs: 0, p95Ms: 30, maxMs: 30 },
    })
    const report = meter.report(2_000)
    expect(soundCarried.lateness).toEqual(report.soundLateness)
    expect(soundCarried.frames).toBe(report.soundFrames)
    expect(new ReceivingMeter(1).soundCarried).toEqual({
      frames: 0,
      holes: null,
      missingMs: null,
      lateness: null,
    })
  })

  it('counts no hole for the time its sound came by the other connection, and one for what came by neither', () => {
    const timeOf = (frame: number): number => 500 + frame * 64
    const heardOn = (meter: ReceivingMeter, from: number, to: number): void => {
      for (let frame = from; frame < to; frame += 1) {
        meter.media(header('audio-frame', timeOf(frame)), 250, frame * 64)
      }
    }
    const elsewhere = (meter: ReceivingMeter, from: number, to: number): void => {
      for (let frame = from; frame < to; frame += 1) meter.soundElsewhere(timeOf(frame))
    }
    const moved = new ReceivingMeter(1)
    heardOn(moved, 0, 20)
    elsewhere(moved, 20, 120)
    heardOn(moved, 120, 140)
    expect(moved.soundCarried).toMatchObject({ frames: 40, holes: 0, missingMs: 0 })
    expect(moved.report(10_000)).toMatchObject({
      soundFrames: 40,
      soundHoles: 0,
      soundMissingMs: 0,
    })
    // Twenty frames came by neither of the two.
    const lost = new ReceivingMeter(1)
    heardOn(lost, 0, 20)
    elsewhere(lost, 20, 100)
    heardOn(lost, 120, 140)
    expect(lost.soundCarried).toMatchObject({ frames: 40, holes: 1, missingMs: 20 * 64 })
    // What the other one brought while this one still does is no step back.
    const both = new ReceivingMeter(1)
    heardOn(both, 0, 10)
    elsewhere(both, 8, 12)
    heardOn(both, 10, 30)
    expect(both.soundCarried).toMatchObject({ frames: 30, holes: 0 })
  })

  it('takes another stream on the same connection for another clock: nothing is missing between the two', () => {
    const meter = new ReceivingMeter(null)
    for (let frame = 0; frame < 20; frame += 1) {
      meter.media(header('audio-frame', 500 + frame * 64), 250, frame * 64)
    }
    meter.anotherStream()
    for (let frame = 0; frame < 20; frame += 1) {
      meter.media(header('audio-frame', 90_000 + frame * 64), 250, 9_000 + frame * 64)
    }
    expect(meter.soundCarried).toMatchObject({ frames: 40, holes: 0, missingMs: 0 })
    expect(meter.soundCarried.lateness?.maxMs).toBe(0)
  })

  it("reads the answer of a hub that says nothing of the sound's travel", () => {
    const meter = watched(2)
    const older = {
      scenario: { watch: 'live-low', audio: true, durationMs: 10_000, line: { kind: 'as-is' } },
      followedMs: 10_000,
      receiving: meter.report(10_000),
      hub: null,
      timeline: [],
    }
    const read = LiveTestReportSchema.safeParse(older)
    expect(read.success).toBe(true)
    expect(read.data?.sound).toBeUndefined()
  })
})
