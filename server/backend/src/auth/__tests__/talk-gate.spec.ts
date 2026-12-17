/**
 * A `deviceGate: 'talk'` data plane serves a talk session to exactly the callers that may open
 * a talk session through the camera (planning#1282 P3e-1): the hub runs
 * `authorize(principal, intercom.startTalkSession on the device)` on EVERY request, on the
 * principal the verifier just returned — a different question from the live-media gate.
 *
 * Disarm checks:
 *   - make `gateLiveMediaPlane` ask the live probe for a 'talk' plane → the "WebRTC but not
 *     intercom" row serves a credential that must not reach the speaker, and the intercom-only
 *     row is refused;
 *   - make `liveMediaAccessOf` ignore its `probe` argument → the same rows;
 *   - count talk requests in the live bucket → the bucket row refuses at 420, not 900.
 */
import { DEVICE_EXTENSION_SCOPE, type CredentialScope } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it, vi } from 'vitest'
import {
  LIVE_MEDIA_RATE,
  TALK_MEDIA_RATE,
  deviceLimiterFor,
  gateLiveMediaPlane,
  mediaLimiterFor,
} from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import type { Principal } from '../credential-verifier.js'
import { adminSession, mintedToken } from './fake-credential-verifier.js'

const CAM = 31
const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === CAM ? 'camera' : null),
  getLocation: () => null,
}
const logger = { warn: vi.fn() }

const DEVICE_CREATE: CredentialScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [CAM] },
  access: ['view', 'create'],
}
const DEVICE_VIEW_ONLY: CredentialScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [CAM] },
  access: ['view'],
}
const WEBRTC_ONLY: CredentialScope = {
  type: 'capability',
  target: 'webrtc-session',
  access: ['view', 'create'],
}
const INTERCOM_ONLY: CredentialScope = {
  type: 'capability',
  target: 'intercom',
  access: ['view', 'create'],
}

function talk(principal: Principal, limiter = createRateLimiter(TALK_MEDIA_RATE)) {
  return gateLiveMediaPlane({
    deviceGate: 'talk',
    principal,
    rest: `/${String(CAM)}/audio`,
    lookup,
    limiter,
    logger,
    addonId: 'stream-broker',
  })
}

describe('talk gate — who may talk through a camera', () => {
  it('serves an admin', () => {
    expect(talk(adminSession())).toEqual({ ok: true, deviceId: CAM })
  })

  it('serves a device credential carrying create on the camera', () => {
    const watch = mintedToken([DEVICE_EXTENSION_SCOPE, DEVICE_CREATE], {
      deviceBinding: 7,
    })
    expect(talk(watch)).toEqual({ ok: true, deviceId: CAM })
  })

  it('refuses a device credential that may only view the camera', () => {
    const watch = mintedToken([DEVICE_EXTENSION_SCOPE, DEVICE_VIEW_ONLY], {
      deviceBinding: 7,
    })
    expect(talk(watch)).toEqual({ ok: false, status: 404 })
  })

  it('refuses a device credential with no camera grant, as an unknown camera', () => {
    const watch = mintedToken([DEVICE_EXTENSION_SCOPE], { deviceBinding: 7 })
    expect(talk(watch)).toEqual({ ok: false, status: 404 })
    expect(talk(adminSession(), createRateLimiter(TALK_MEDIA_RATE))).toMatchObject({ ok: true })
  })

  it('refuses a credential that may watch over WebRTC but has no intercom create', () => {
    const webrtcOnly = mintedToken([DEVICE_EXTENSION_SCOPE, WEBRTC_ONLY], {
      deviceBinding: 7,
    })
    expect(talk(webrtcOnly)).toEqual({ ok: false, status: 404 })
  })

  it('serves a credential with intercom create, which the live gate would not', () => {
    const intercomOnly = mintedToken([DEVICE_EXTENSION_SCOPE, INTERCOM_ONLY], {
      deviceBinding: 7,
    })
    expect(talk(intercomOnly)).toEqual({ ok: true, deviceId: CAM })
    expect(
      gateLiveMediaPlane({
        deviceGate: 'live-media',
        principal: intercomOnly,
        rest: `/${String(CAM)}/session`,
        lookup,
        limiter: createRateLimiter(LIVE_MEDIA_RATE),
        logger,
        addonId: 'stream-broker',
      }),
    ).toEqual({ ok: false, status: 404 })
  })

  it('tags the refusal with the device', () => {
    logger.warn.mockClear()
    talk(mintedToken([DEVICE_EXTENSION_SCOPE], { deviceBinding: 7 }))
    expect(logger.warn).toHaveBeenCalledWith(
      'live media: refused',
      expect.objectContaining({ tags: { deviceId: CAM } }),
    )
  })
})

describe('talk gate — its own bucket', () => {
  it('lets ten chunks a second through, past the live plane and the device 120/min', () => {
    const limiters = {
      live: createRateLimiter(LIVE_MEDIA_RATE),
      talk: createRateLimiter(TALK_MEDIA_RATE),
    }
    const principal = adminSession()
    expect(mediaLimiterFor('talk', limiters)).toBe(limiters.talk)
    expect(mediaLimiterFor('live-media', limiters)).toBe(limiters.live)
    for (let i = 0; i < 700; i += 1) {
      expect(talk(principal, mediaLimiterFor('talk', limiters))).toMatchObject({
        ok: true,
      })
    }
    // a minute of talk did not spend the live bucket
    expect(
      gateLiveMediaPlane({
        deviceGate: 'live-media',
        principal,
        rest: `/${String(CAM)}/frame`,
        lookup,
        limiter: mediaLimiterFor('live-media', limiters),
        logger,
        addonId: 'stream-broker',
      }),
    ).toMatchObject({ ok: true })
  })

  it('answers 429 with a wait once the talk bucket is spent', () => {
    const limiter = createRateLimiter(TALK_MEDIA_RATE)
    const principal = adminSession()
    for (let i = 0; i < TALK_MEDIA_RATE.max; i += 1) talk(principal, limiter)
    expect(talk(principal, limiter)).toMatchObject({ ok: false, status: 429 })
  })

  it('leaves the device-credential 120/min off a gated plane', () => {
    const device = createRateLimiter({ windowMs: 60_000, max: 120 })
    expect(deviceLimiterFor('talk', device)).toEqual({})
  })
})
