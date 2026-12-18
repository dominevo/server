import { describe, expect, it } from 'vitest'
import { NcMediaPolicySchema, NcRulePatchSchema } from '../notification-rules.cap.js'

describe('media.liveTransport / media.liveProfile (planning#1359)', () => {
  it('round-trips an explicit webrtc, an explicit hls with its profile, and an absent choice', () => {
    const webrtc = NcMediaPolicySchema.parse({
      live: true,
      liveTransport: 'webrtc',
    })
    expect(webrtc.liveTransport).toBe('webrtc')
    const hls = NcMediaPolicySchema.parse({
      live: true,
      liveTransport: 'hls',
      liveProfile: 'mid',
    })
    expect([hls.liveTransport, hls.liveProfile]).toEqual(['hls', 'mid'])
    const absent = NcMediaPolicySchema.parse({ live: true })
    expect(absent.liveTransport).toBeUndefined()
    expect(absent.liveProfile).toBeUndefined()
    expect('liveTransport' in absent).toBe(false)
  })

  it('survives a patch and refuses a transport or profile it does not know', () => {
    const patch = NcRulePatchSchema.parse({
      media: { live: true, liveTransport: 'hls' },
    })
    expect(patch.media?.liveTransport).toBe('hls')
    expect(() => NcMediaPolicySchema.parse({ liveTransport: 'rtsp' })).toThrow()
    expect(() => NcMediaPolicySchema.parse({ liveProfile: 'auto' })).toThrow()
  })
})
