/**
 * How often the hub is asked about TVs and playbacks: only while someone is looking, quickly while
 * one of this person's titles runs, now and then otherwise, and never again once the answer is final.
 */
import { describe, expect, it } from 'vitest'
import type { CastSession } from '../media-cast.js'
import {
  SESSION_REFRESH_MS,
  SESSIONS_ACTIVE_REFRESH_MS,
  SESSIONS_IDLE_REFRESH_MS,
  TARGETS_REFRESH_MS,
  sessionRefreshMs,
  sessionsRefreshMs,
  targetsRefreshMs,
} from '../use-media-cast.js'

const session = (over: Partial<CastSession> = {}): CastSession => ({
  sessionId: 's1',
  itemId: 'm1',
  deviceId: 1,
  userId: 'u1',
  state: 'playing',
  positionMs: 1,
  durationMs: 2,
  startedAt: 10,
  endedReason: null,
  ...over,
})

describe('the list of TVs', () => {
  it('is re-read every few seconds while its sheet is open, and not at all while it is closed', () => {
    expect(targetsRefreshMs(true)).toBe(TARGETS_REFRESH_MS)
    expect(targetsRefreshMs(false)).toBe(false)
  })
})

describe('the list of playbacks', () => {
  it('is re-read quickly while one of mine runs', () => {
    expect(sessionsRefreshMs({ watching: true, data: [session()], userId: 'u1' })).toBe(
      SESSIONS_ACTIVE_REFRESH_MS,
    )
  })

  it('is checked only now and then while none of mine runs', () => {
    expect(SESSIONS_IDLE_REFRESH_MS).toBeGreaterThanOrEqual(30_000)
    expect(sessionsRefreshMs({ watching: true, data: [], userId: 'u1' })).toBe(
      SESSIONS_IDLE_REFRESH_MS,
    )
    expect(sessionsRefreshMs({ watching: true, data: undefined, userId: 'u1' })).toBe(
      SESSIONS_IDLE_REFRESH_MS,
    )
    expect(
      sessionsRefreshMs({ watching: true, data: [session({ state: 'ended' })], userId: 'u1' }),
    ).toBe(SESSIONS_IDLE_REFRESH_MS)
  })

  it("another person's playback does not make it quick", () => {
    expect(
      sessionsRefreshMs({ watching: true, data: [session({ userId: 'u2' })], userId: 'u1' }),
    ).toBe(SESSIONS_IDLE_REFRESH_MS)
  })

  it('is not re-read under another page, nor once the hub said it has no such service', () => {
    expect(sessionsRefreshMs({ watching: false, data: [session()], userId: 'u1' })).toBe(false)
    expect(sessionsRefreshMs({ watching: true, data: null, userId: 'u1' })).toBe(false)
  })
})

describe('one playback', () => {
  it('is followed while it runs and until the first answer', () => {
    expect(sessionRefreshMs(session())).toBe(SESSION_REFRESH_MS)
    expect(sessionRefreshMs(undefined)).toBe(SESSION_REFRESH_MS)
  })

  it('is final once it ended or the hub no longer knows it', () => {
    expect(sessionRefreshMs(session({ state: 'ended' }))).toBe(false)
    expect(sessionRefreshMs(null)).toBe(false)
  })
})
