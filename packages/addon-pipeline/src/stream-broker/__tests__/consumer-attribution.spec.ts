import { type DeviceConsumer, formatConsumerUserAgent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { flattenBrokerClients } from '../device-consumers.js'
import { JpegFramePlane } from '../jpeg-live/jpeg-frame-plane.js'
import { watchSessionConsumers } from '../jpeg-live/watch-live-consumers.js'
import type { WatchSession } from '../jpeg-live/watch-live-sessions.js'
import { attributeRestreamClient } from '../rtsp/restream-attribution.js'
import { talkLeaseConsumers } from '../talk/talk-consumers.js'
import { TalkLeases } from '../talk/talk-lease.js'

const base = { remoteAddr: '10.0.0.2', intent: null, muted: false } as const

describe('restream attribution precedence', () => {
  it('reads the dial declaration over the path intent and the old prefixes', () => {
    const userAgent = formatConsumerUserAgent({
      kind: 'homekit',
      ownerAddonId: 'export-hap',
      label: 'live',
    })
    const a = attributeRestreamClient({ ...base, userAgent, intent: 'detection' })
    expect(a).toMatchObject({ kind: 'homekit', ownerAddonId: 'export-hap', label: 'live' })
  })

  it('falls back to intent, then the old prefixes, then unknown', () => {
    expect(attributeRestreamClient({ ...base, userAgent: null, intent: 'recording' }).kind).toBe(
      'recording',
    )
    expect(attributeRestreamClient({ ...base, userAgent: 'decode/1/x' }).kind).toBe('pipeline')
    expect(attributeRestreamClient({ ...base, userAgent: 'Lavf60' }).kind).toBe('unknown')
  })
})

describe('watch JPEG sessions are attributed consumers', () => {
  const session: WatchSession = {
    sid: 's1',
    deviceId: 7,
    owner: 'alice',
    client: 'watch-phone',
    intent: 'play',
    width: 640,
    fps: 2,
    slot: 'low',
    lease: { pipelineKey: 'k', plane: new JpegFramePlane() },
    openedAt: 1000,
    lastTouchAt: 1000,
    poll: null,
    busy: Promise.resolve(),
  }
  it('names the kind and the client label, never the person who owns the session', () => {
    const [c] = watchSessionConsumers([session])
    expect(c?.attribution).toMatchObject({
      kind: 'jpeg-watch',
      label: 'watch-phone',
    })
    expect(JSON.stringify(c)).not.toContain('alice')
  })
  it('lists nothing when there is no session', () => {
    expect(watchSessionConsumers([])).toEqual([])
  })
})

describe('talk leases are attributed consumers heading up', () => {
  it('shows the watch and the webrtc holder as kind talk, direction up', () => {
    const leases = new TalkLeases(() => 5000)
    leases.tryAcquire(3, 'watch')
    const watch: readonly DeviceConsumer[] = talkLeaseConsumers(leases, 3)
    expect(watch).toHaveLength(1)
    expect(watch[0]?.attribution).toMatchObject({ kind: 'talk', label: 'watch', direction: 'up' })
    leases.release(3, 'watch')
    leases.tryAcquire(3, 'webrtc')
    expect(talkLeaseConsumers(leases, 3)[0]?.attribution.label).toBe('webrtc')
  })
  it('shows nothing when the speaker is free or on another camera', () => {
    const leases = new TalkLeases()
    leases.tryAcquire(3, 'watch')
    expect(talkLeaseConsumers(leases, 4)).toEqual([])
  })
})

describe('flattenBrokerClients', () => {
  it('turns an rtsp row into an attributed, killable consumer and an audio row into a pipeline one', () => {
    const out = flattenBrokerClients({
      brokerId: '7/main',
      role: 'profile',
      clients: {
        rtsp: [
          {
            sessionId: 'a',
            remoteAddr: '10.0.0.2',
            playing: true,
            muted: false,
            connectedAt: 10,
            lastRtpAt: 10,
            bytesSent: 0,
            attribution: { kind: 'onvif', label: 'profile_0', media: 'both' },
          },
        ],
        audio: [{ tag: 'analyzer', subscribedAt: 20, chunksDelivered: 0 }],
        encoded: [],
        pipeClients: 0,
        encodedSubscribers: 0,
      },
    })
    expect(out.map((c) => c.attribution.kind)).toEqual(['onvif', 'pipeline'])
    expect(out[0]?.killable).toEqual({ channel: 'rtsp', handle: 'a' })
  })
})
