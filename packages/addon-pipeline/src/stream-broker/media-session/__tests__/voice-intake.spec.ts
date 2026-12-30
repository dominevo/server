/**
 * Which voice frames go to a camera (planning#1368).
 *
 * Disarm (each was run): no `lateMs` test -> "300 ms"; no `isAfter` -> "order"; no size test -> "too long";
 * the allowance always enough -> "faster than speech"; `zero` never lowered -> "the way of talk.start".
 */
import type { MediaMessage } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { VOICE_FRAME_MAX_BYTES, VOICE_LATE_MAX_MS, VoiceIntake } from '../voice-intake.js'

let now = 0
let intake: VoiceIntake
beforeEach(() => {
  now = 50_000
  intake = new VoiceIntake(() => now)
})

const flags = { keyframe: false, discontinuity: false, burst: false, still: false, more: false }
const frame = (seq: number, timeMs: number, bytes = 320): MediaMessage => ({
  header: { kind: 'voice', flags, seq, timeMs, ptsMinusDtsMs: 0, epoch: 0, run: 0, stream: 1 },
  payload: new Uint8Array(bytes),
})

describe('voice intake', () => {
  it('takes speech as it is spoken, for as long as it lasts', () => {
    for (let seq = 0; seq < 3_000; seq += 1) {
      now += 40
      expect(intake.take(frame(seq, seq * 40)).take).toBe(true)
    }
  })

  it('does not take what is more than 300 ms late, and confirms it all the same', () => {
    now += VOICE_LATE_MAX_MS
    expect(intake.take(frame(0, 0)).take).toBe(true)
    now += 41
    expect(intake.take(frame(1, 40))).toEqual({ take: false, read: true, why: 'too-late' })
  })

  it('tells how late a frame is by the time of its turn', () => {
    const verdict = intake.take(frame(0, 0))
    now += 250
    expect(verdict.take && verdict.lateMs()).toBe(250)
  })

  it('measures from the message that came fastest, not from the way of talk.start', () => {
    // `talk.start` took 200 ms longer than the voice does.
    expect(intake.take(frame(0, 200)).take).toBe(true)
    now += 301
    expect(intake.take(frame(1, 200)).take).toBe(false)
  })

  it('keeps the order: an older or repeated number is malformed', () => {
    expect(intake.take(frame(5, 0)).take).toBe(true)
    for (const seq of [5, 4]) {
      expect(intake.take(frame(seq, 0))).toEqual({ take: false, read: false, why: 'malformed' })
    }
  })

  it('goes on where the numbers go round', () => {
    expect(intake.take(frame(0xffff_ffff, 0)).take).toBe(true)
    expect(intake.take(frame(0, 40)).take).toBe(true)
  })

  it('does not take a frame that is empty or too long', () => {
    for (const bytes of [0, VOICE_FRAME_MAX_BYTES + 1]) {
      expect(intake.take(frame(1, 0, bytes))).toMatchObject({ take: false, why: 'malformed' })
    }
  })

  it('takes what a slow link held back, and nothing that comes faster than speech', () => {
    const verdicts = Array.from({ length: 200 }, (_, seq) => intake.take(frame(seq, 0)))
    expect(verdicts.filter((verdict) => verdict.take)).toHaveLength(25)
    expect(verdicts.at(-1)).toEqual({ take: false, read: false, why: 'too-fast' })
  })
})
