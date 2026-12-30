/**
 * When a talker asks for the speaker again (planning#1368, D1326).
 *
 * Disarm (each was run): the wait not doubled in `ended` -> "waits twice as long"; `startAfresh` left out
 * of `sound` -> "was quiet"; the wait not set back in `accepted` -> "was heard".
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { SPEAKER_QUIET_MS, TALK_REFUSED_IN_A_ROW_MAX } from '../speaker-hold.js'
import { TALK_RETRY_FIRST_MS, TALK_RETRY_MAX_MS, TalkRetry } from '../talk-retry.js'

const FRAME_MS = 20

let now = 0
let retry = new TalkRetry()

/** One session that ends; with `heard` the camera took a frame of it. */
function session(heard = false): void {
  retry.opened()
  if (heard) retry.accepted()
  retry.ended()
}

/** How long a client that keeps sending waits for its next session. */
function waited(): number {
  const from = now
  while (!retry.due()) {
    now += FRAME_MS
    retry.sound()
  }
  return now - from
}

beforeEach(() => {
  now = 1_000_000
  retry = new TalkRetry(() => now)
  retry.sound()
})

describe('a session the camera took nothing of', () => {
  it('waits twice as long each time, up to a minute', () => {
    const waits = Array.from({ length: 8 }, () => {
      session()
      return waited()
    })
    expect(waits.map((ms) => ms / TALK_RETRY_FIRST_MS)).toEqual([1, 2, 4, 8, 16, 32, 60, 60])
    expect(waits.at(-1)).toBe(TALK_RETRY_MAX_MS)
  })

  it('starts from the beginning when a talk was heard', () => {
    for (let i = 0; i < 4; i += 1) session()
    session(true)
    expect(waited()).toBe(TALK_RETRY_FIRST_MS)
    session()
    expect(waited()).toBe(TALK_RETRY_FIRST_MS)
  })

  it('starts from the beginning when the talker was quiet', () => {
    for (let i = 0; i < 5; i += 1) session()
    now += SPEAKER_QUIET_MS
    expect(retry.due()).toBe(false)
    retry.sound()
    expect(retry.due()).toBe(true)
    session()
    expect(waited()).toBe(TALK_RETRY_FIRST_MS)
  })

  it('is said once', () => {
    expect(retry.repeats).toBe(false)
    session()
    expect(retry.repeats).toBe(true)
    retry.opened()
    expect(retry.repeats).toBe(true)
    retry.accepted()
    expect(retry.repeats).toBe(false)
  })
})

describe('a session that is on', () => {
  it('ends after so many frames in a row that were not taken', () => {
    retry.opened()
    const refused = (times: number) => Array.from({ length: times }, () => retry.refused())
    expect(refused(TALK_REFUSED_IN_A_ROW_MAX - 1)).not.toContain(true)
    retry.accepted()
    expect(refused(TALK_REFUSED_IN_A_ROW_MAX - 1)).not.toContain(true)
    expect(retry.refused()).toBe(true)
  })
})

describe('a speaker that somebody else has', () => {
  it('is asked for once a second and said once, until this talker had it or was quiet', () => {
    for (const first of [true, false, false]) {
      retry.notOpened()
      expect(retry.busy()).toBe(first)
      expect(waited()).toBe(TALK_RETRY_FIRST_MS)
    }
    session(true)
    expect(retry.busy()).toBe(true)
    now += SPEAKER_QUIET_MS
    retry.sound()
    expect(retry.busy()).toBe(true)
  })
})
