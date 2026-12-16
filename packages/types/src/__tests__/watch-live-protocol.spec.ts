import { describe, expect, it } from 'vitest'

import * as client from '../client.js'
import {
  WATCH_LIVE_FPS_PRESETS,
  WATCH_LIVE_HEADERS,
  WATCH_LIVE_WIDTHS,
  WatchLiveRefusalSchema,
  WatchLiveSessionRequestSchema,
  snapWatchLiveFps,
  snapWatchLiveWidth,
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
