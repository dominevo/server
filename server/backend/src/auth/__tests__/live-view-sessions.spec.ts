/**
 * A live-view token probes only the media sessions it opened (planning#1439).
 *
 * Disarm: make `owns` answer true for an unknown token or session, or skip the TTL prune, and
 * the matching case fails.
 */
import { describe, expect, it } from 'vitest'
import {
  LIVE_VIEW_SESSIONS_MAX_PER_TOKEN,
  LIVE_VIEW_SESSIONS_TTL_MS,
  LiveViewSessions,
} from '../live-view-sessions.js'

describe('LiveViewSessions', () => {
  it('owns a session only for the token that recorded it', () => {
    const s = new LiveViewSessions(() => 0)
    s.record('tok-a', 'sess-1')
    expect(s.owns('tok-a', 'sess-1')).toBe(true)
    expect(s.owns('tok-b', 'sess-1')).toBe(false)
    expect(s.owns('tok-a', 'sess-2')).toBe(false)
  })

  it('forgets a token after its life plus slack', () => {
    let t = 0
    const s = new LiveViewSessions(() => t)
    s.record('tok-a', 'sess-1')
    t = LIVE_VIEW_SESSIONS_TTL_MS + 1
    expect(s.owns('tok-a', 'sess-1')).toBe(false)
  })

  it('bounds the sessions kept per token, the oldest first', () => {
    const s = new LiveViewSessions(() => 0)
    for (let i = 0; i <= LIVE_VIEW_SESSIONS_MAX_PER_TOKEN; i += 1) s.record('tok-a', `sess-${i}`)
    expect(s.owns('tok-a', 'sess-0')).toBe(false)
    expect(s.owns('tok-a', `sess-${LIVE_VIEW_SESSIONS_MAX_PER_TOKEN}`)).toBe(true)
  })
})
