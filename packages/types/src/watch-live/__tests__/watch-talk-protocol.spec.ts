import { describe, expect, it } from 'vitest'

import { WATCH_LIVE_REFUSAL_REASONS } from '../watch-live-protocol.js'
import {
  WATCH_TALK_REFUSAL_REASONS,
  WatchTalkAudioQuerySchema,
  WatchTalkRefusalSchema,
  parseWatchTalkPath,
} from '../watch-talk-protocol.js'

describe('watch talk protocol', () => {
  it('speaks the watch-live refusal vocabulary and adds busy and talk-unsupported', () => {
    expect(WATCH_TALK_REFUSAL_REASONS).toEqual([
      ...WATCH_LIVE_REFUSAL_REASONS,
      'busy',
      'talk-unsupported',
    ])
    expect(WatchTalkRefusalSchema.parse({ reason: 'busy', retryAfterS: 12 })).toEqual({
      reason: 'busy',
      retryAfterS: 12,
    })
  })

  it('parses only the session and audio resources of a camera', () => {
    expect(parseWatchTalkPath('/31/session')).toEqual({
      deviceId: 31,
      resource: 'session',
    })
    expect(parseWatchTalkPath('/31/audio')).toEqual({
      deviceId: 31,
      resource: 'audio',
    })
    for (const bad of ['/31', '/31/frame', '/abc/audio', '/0/audio', '/31/audio/x']) {
      expect(parseWatchTalkPath(bad)).toBeNull()
    }
  })

  it('reads the audio query: a sid and a non-negative integer seq', () => {
    expect(WatchTalkAudioQuerySchema.parse({ sid: 'a', seq: '7' })).toEqual({
      sid: 'a',
      seq: 7,
    })
    for (const bad of [
      { sid: '', seq: '1' },
      { sid: 'a', seq: '-1' },
      { sid: 'a', seq: '1.5' },
      { sid: 'a', seq: '' },
    ]) {
      expect(WatchTalkAudioQuerySchema.safeParse(bad).success).toBe(false)
    }
  })
})
