import { describe, expect, it } from 'vitest'

import * as client from '../client.js'
import {
  parseWatchLiveAudioPath,
  snapWatchLiveFps,
  snapWatchLiveWidth,
  WATCH_LIVE_FPS_PRESETS,
  WATCH_LIVE_HEADERS,
  WATCH_LIVE_WIDTHS,
  WatchLiveRefusalSchema,
  WatchLiveSessionRequestSchema,
  WatchLiveSessionSchema,
} from '../watch-live/watch-live-protocol.js'

describe('the watch live-image wire', () => {
  it('defaults to the low slot, 320 px, 2 fps and a glance (never a wake)', () => {
    expect(WatchLiveSessionRequestSchema.parse({ client: 'watch' })).toEqual({
      w: 320,
      fps: 2,
      slot: 'low',
      intent: 'glance',
      client: 'watch',
    })
  })

  it('refuses a rate above 5, a rate of 0 and a request with no client', () => {
    expect(WatchLiveSessionRequestSchema.safeParse({ client: 'w', fps: 6 }).success).toBe(false)
    expect(WatchLiveSessionRequestSchema.safeParse({ client: 'w', fps: 0 }).success).toBe(false)
    expect(WatchLiveSessionRequestSchema.safeParse({}).success).toBe(false)
  })

  it('snaps a width UP to the ladder and a rate DOWN to a preset', () => {
    expect(WATCH_LIVE_WIDTHS).toEqual([240, 320, 480])
    expect(WATCH_LIVE_FPS_PRESETS).toEqual([1, 2, 4])
    expect([100, 240, 241, 480, 4000].map(snapWatchLiveWidth)).toEqual([240, 240, 320, 480, 480])
    expect([1, 2, 3, 4, 5].map(snapWatchLiveFps)).toEqual([1, 2, 2, 4, 4])
  })

  it('names the header set and a refusal that carries wakeable', () => {
    expect(WATCH_LIVE_HEADERS.refusal).toBe('x-live-refusal')
    expect(
      WatchLiveRefusalSchema.parse({ reason: 'battery-asleep', wakeable: true, retryAfterS: 5 }),
    ).toEqual({ reason: 'battery-asleep', wakeable: true, retryAfterS: 5 })
    expect(WatchLiveRefusalSchema.safeParse({ reason: 'nope' }).success).toBe(false)
  })

  it('is exported from the client entry the viewer bundles', () => {
    expect(typeof client.WatchLiveSessionRequestSchema.parse).toBe('function')
    expect(client.WATCH_LIVE_PLANE_PREFIX).toBe('live')
    expect(client.snapWatchLiveFps(3)).toBe(2)
  })
})

describe('watch live audio wire (planning#1282 P3e-2)', () => {
  const base = {
    sid: 's',
    w: 320,
    fps: 2,
    slot: 'low',
    ladder: { widths: [320], fps: [2] },
    keepaliveMs: 15000,
    pollMs: 8000,
    talk: false,
  }
  const token = 'A'.repeat(32)

  it('requires the talk flag: a client must never have to guess whether to draw a mic', () => {
    const { talk: _talk, ...withoutTalk } = base
    expect(WatchLiveSessionSchema.safeParse(withoutTalk).success).toBe(false)
  })

  it('accepts a session without audio and with audio.url', () => {
    expect(WatchLiveSessionSchema.safeParse(base).success).toBe(true)
    const withAudio = WatchLiveSessionSchema.parse({ ...base, audio: { url: '/x/index.m3u8' } })
    expect(withAudio.audio?.url).toBe('/x/index.m3u8')
    expect(WatchLiveSessionSchema.safeParse({ ...base, audio: {} }).success).toBe(false)
  })

  it('parses only playlist and segment paths with a long token', () => {
    expect(parseWatchLiveAudioPath(`/7/${token}/index.m3u8`)).toEqual({
      deviceId: 7,
      token,
      resource: 'playlist',
      seq: null,
    })
    expect(parseWatchLiveAudioPath(`/7/${token}/seg-12.aac`)?.seq).toBe(12)
    expect(parseWatchLiveAudioPath(`/7/short/index.m3u8`)).toBeNull()
    expect(parseWatchLiveAudioPath(`/7/${token}/other`)).toBeNull()
    expect(parseWatchLiveAudioPath(`/0/${token}/index.m3u8`)).toBeNull()
  })
})
