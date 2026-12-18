import { describe, expect, it } from 'vitest'

import * as client from '../client.js'
import {
  LIVE_HLS_DEFAULT_PROFILE,
  LiveHlsRefusalSchema,
  LiveHlsSessionRequestSchema,
  LiveHlsSessionSchema,
  liveHlsSessionPath,
  parseLiveHlsMediaPath,
  parseLiveHlsSessionPath,
} from '../live-hls/live-hls-protocol.js'
import { WATCH_LIVE_REFUSAL_REASONS } from '../watch-live/watch-live-protocol.js'

const TOKEN = 'A'.repeat(32)

describe('the LL-HLS media path parser', () => {
  it('round-trips every resource the playlist advertises', () => {
    expect(parseLiveHlsMediaPath(`/7/${TOKEN}/index.m3u8`)).toEqual({
      deviceId: 7,
      token: TOKEN,
      resource: 'playlist',
    })
    expect(parseLiveHlsMediaPath(`/7/${TOKEN}/init.mp4`)).toEqual({
      deviceId: 7,
      token: TOKEN,
      resource: 'init',
    })
    expect(parseLiveHlsMediaPath(`/7/${TOKEN}/part-12.3.m4s`)).toEqual({
      deviceId: 7,
      token: TOKEN,
      resource: 'part',
      msn: 12,
      part: 3,
    })
    expect(parseLiveHlsMediaPath(`/7/${TOKEN}/seg-12.m4s`)).toEqual({
      deviceId: 7,
      token: TOKEN,
      resource: 'segment',
      msn: 12,
    })
  })

  it('refuses a short token, a query, a traversal, a foreign name and a bad device', () => {
    for (const bad of [
      `/7/${'A'.repeat(31)}/index.m3u8`,
      `/7/${TOKEN}/index.m3u8?_HLS_msn=3`,
      `/7/${TOKEN}/../index.m3u8`,
      `/7/${TOKEN}/seg-12.aac`,
      `/7/${TOKEN}/part-12.m4s`,
      `/7/${TOKEN}/index.m3u8/x`,
      `/0/${TOKEN}/index.m3u8`,
      `/${TOKEN}/index.m3u8`,
    ]) {
      expect(parseLiveHlsMediaPath(bad), bad).toBeNull()
    }
  })
})

describe('the LL-HLS session wire', () => {
  it('defaults the intent to glance (never a wake) and leaves the profile to the plane', () => {
    expect(LiveHlsSessionRequestSchema.parse({ client: 'nce' })).toEqual({
      intent: 'glance',
      client: 'nce',
    })
    expect(
      LiveHlsSessionRequestSchema.parse({
        client: 'nce',
        intent: 'play',
        profile: 'mid',
      }),
    ).toEqual({ intent: 'play', client: 'nce', profile: 'mid' })
    expect(LiveHlsSessionRequestSchema.safeParse({ intent: 'play' }).success).toBe(false)
    expect(LiveHlsSessionRequestSchema.safeParse({ client: 'c', profile: 'auto' }).success).toBe(
      false,
    )
  })

  it('requires every field of a session', () => {
    const session = {
      sid: 's',
      url: '/addon/stream-broker/live-hls-media/7/tok/index.m3u8',
      profile: 'low',
      keepaliveMs: 15000,
      partTargetMs: 250,
    }
    expect(LiveHlsSessionSchema.parse(session)).toEqual(session)
    const { partTargetMs: _p, ...withoutPart } = session
    expect(LiveHlsSessionSchema.safeParse(withoutPart).success).toBe(false)
  })

  it('refuses with the watch plane vocabulary, no more and no fewer', () => {
    for (const reason of WATCH_LIVE_REFUSAL_REASONS) {
      expect(LiveHlsRefusalSchema.safeParse({ reason }).success, reason).toBe(true)
    }
    expect(LiveHlsRefusalSchema.safeParse({ reason: 'hls-broke' }).success).toBe(false)
  })

  it('parses only /<id>/session and names the gated path', () => {
    expect(parseLiveHlsSessionPath('/7/session')).toBe(7)
    expect(parseLiveHlsSessionPath('/7/frame')).toBeNull()
    expect(parseLiveHlsSessionPath('/7/session/x')).toBeNull()
    expect(liveHlsSessionPath(7)).toBe('/addon/stream-broker/live-hls/7/session')
    expect(
      parseLiveHlsSessionPath(liveHlsSessionPath(7).replace('/addon/stream-broker/live-hls', '')),
    ).toBe(7)
  })

  it('pins the default profile and exports the client entry the viewer bundles', () => {
    expect(LIVE_HLS_DEFAULT_PROFILE).toBe('low')
    expect(client.parseLiveHlsMediaPath(`/7/${TOKEN}/init.mp4`)?.resource).toBe('init')
    expect(client.LIVE_HLS_PLANE_PREFIX).toBe('live-hls')
    expect(client.LIVE_HLS_MEDIA_PLANE_PREFIX).toBe('live-hls-media')
  })
})
