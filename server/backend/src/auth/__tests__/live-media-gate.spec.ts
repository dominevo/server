/**
 * A `deviceGate: 'live-media'` data plane serves a picture of a camera to exactly the callers a
 * WebRTC live view would serve (planning#1282 P3a): the hub runs
 * `authorize(principal, webrtcSession.createSession on the device)` on EVERY request, on the
 * principal the verifier just returned.
 *
 * One row per caller kind, then the properties the plane promises:
 *   - a refusal and an unknown camera are the SAME 404 (the plane is not a camera oracle);
 *   - a credential revoked mid-session is refused on its next request, not at the end of a session;
 *   - a token that holds `snapshot` but not `webrtc-session` is not served (the old gap);
 *   - the plane has its own bucket: 429 + the wait, per credential, and a device credential's
 *     120/min does not apply to it.
 *
 * Disarm checks:
 *   - make `liveMediaAccessOf` return true → the "refused" rows and the snapshot-only row fail;
 *   - drop the `getType(...) !== null` test → the unknown-camera row serves an admin;
 *   - read the principal once per session instead of per request → the revoked row passes.
 */
import { DEVICE_EXTENSION_SCOPE, type CredentialScope } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it, vi } from 'vitest'
import {
  LIVE_MEDIA_RATE,
  authorizeAddonBearer,
  authorizeLiveMediaRequest,
  deviceLimiterFor,
  gateLiveMediaPlane,
  liveMediaRefusalReply,
  liveMediaDeviceIdOf,
  type AddonRouteTarget,
} from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import type { CredentialVerifier, Principal } from '../credential-verifier.js'
import { adminSession, mintedToken, personSession } from './fake-credential-verifier.js'

const CAM = 31
const OTHER_CAM = 32
const UNKNOWN = 999

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === CAM || id === OTHER_CAM ? 'camera' : null),
  getLocation: () => null,
}

const PLANE: AddonRouteTarget = {
  addonId: 'stream-broker',
  method: 'GET',
  access: 'viewer',
  share: [],
  deviceExtension: true,
}

const WEBRTC: CredentialScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [CAM] },
  access: ['view', 'create'],
}
/** What lets a minted token through the plane's own `viewer` tier; the device gate comes after it. */
const PLANE_GRANT: CredentialScope = {
  type: 'addon',
  target: 'stream-broker',
  access: ['view'],
}
const SNAPSHOT_ONLY: CredentialScope = {
  type: 'capability',
  target: 'snapshot',
  access: ['view'],
}

const logger = { warn: vi.fn() }

function gate(principal: Principal, rest: string, limiter = createRateLimiter(LIVE_MEDIA_RATE)) {
  return authorizeLiveMediaRequest({
    principal,
    rest,
    lookup,
    limiter,
    logger,
    addonId: 'stream-broker',
  })
}

const callers: readonly {
  readonly kind: string
  readonly principal: Principal
}[] = [
  { kind: 'admin session', principal: adminSession() },
  {
    kind: 'person session with the camera in its grant',
    principal: personSession([{ type: 'grants', items: [{ kind: 'device', deviceId: CAM }] }]),
  },
  {
    kind: 'integration token with a device grant',
    principal: mintedToken([WEBRTC]),
  },
  {
    kind: 'device credential carrying the camera grant',
    principal: mintedToken([DEVICE_EXTENSION_SCOPE, WEBRTC], {
      deviceBinding: 7,
    }),
  },
]

describe('live-media gate — served', () => {
  for (const { kind, principal } of callers) {
    it(`serves a ${kind}`, () => {
      expect(gate(principal, `/${String(CAM)}/session`)).toEqual({
        ok: true,
        deviceId: CAM,
      })
    })
  }
})

describe('live-media gate — refused with the 404 of an unknown camera', () => {
  const refused: readonly {
    readonly kind: string
    readonly principal: Principal
  }[] = [
    {
      kind: 'person without the camera',
      principal: personSession([{ type: 'grants', items: [] }]),
    },
    {
      kind: 'token holding snapshot but not webrtc-session',
      principal: mintedToken([SNAPSHOT_ONLY]),
    },
    {
      kind: 'token granted another camera only',
      principal: mintedToken([WEBRTC]),
    },
    {
      kind: 'device credential with no camera grant',
      principal: mintedToken([DEVICE_EXTENSION_SCOPE], { deviceBinding: 7 }),
    },
  ]

  for (const { kind, principal } of refused) {
    it(`refuses a ${kind}`, () => {
      const target = kind === 'token granted another camera only' ? OTHER_CAM : CAM
      expect(gate(principal, `/${String(target)}.jpg`)).toEqual({
        ok: false,
        status: 404,
      })
    })
  }

  it('answers an admin on an unknown camera exactly as it answers a refusal', () => {
    const unknown = gate(adminSession(), `/${String(UNKNOWN)}/session`)
    const refusedCaller = gate(mintedToken([SNAPSHOT_ONLY]), `/${String(CAM)}/session`)
    expect(unknown).toEqual({ ok: false, status: 404 })
    expect(unknown).toEqual(refusedCaller)
  })

  it('refuses a path that names no camera', () => {
    for (const rest of ['/', '/abc', '/0', '/-1', '/31x/session']) {
      expect(gate(adminSession(), rest)).toEqual({ ok: false, status: 404 })
    }
  })

  it('tags the refusal with the device', () => {
    logger.warn.mockClear()
    gate(mintedToken([SNAPSHOT_ONLY]), `/${String(CAM)}/session`)
    expect(logger.warn).toHaveBeenCalledWith(
      'live media: refused',
      expect.objectContaining({ tags: { deviceId: CAM } }),
    )
  })
})

describe('live-media gate — per request, not per session', () => {
  it('stops serving a credential revoked between two requests', async () => {
    let revoked = false
    const token = mintedToken([PLANE_GRANT, WEBRTC], {
      credentialId: 'tok-live',
    })
    const verifier: CredentialVerifier = {
      verify: async () => (revoked ? null : token),
      refusalOf: async () => (revoked ? 'revoked' : null),
    }
    const limiter = createRateLimiter(LIVE_MEDIA_RATE)
    const request = async () => {
      const auth = await authorizeAddonBearer({
        bearer: 'b',
        verifier,
        target: PLANE,
        logger,
      })
      return auth.ok ? gate(auth.principal, `/${String(CAM)}/frame`, limiter) : auth
    }
    expect(await request()).toMatchObject({ ok: true })
    revoked = true
    expect(await request()).toMatchObject({
      ok: false,
      status: 401,
      reason: 'revoked',
    })
  })

  it('stops serving a token whose grant was narrowed between two requests', async () => {
    let scopes: readonly CredentialScope[] = [PLANE_GRANT, WEBRTC]
    const verifier: CredentialVerifier = {
      verify: async () => mintedToken(scopes),
      refusalOf: async () => null,
    }
    const request = async () => {
      const auth = await authorizeAddonBearer({
        bearer: 'b',
        verifier,
        target: PLANE,
        logger,
      })
      return auth.ok ? gate(auth.principal, `/${String(CAM)}/frame`) : auth
    }
    expect(await request()).toMatchObject({ ok: true })
    scopes = [PLANE_GRANT, SNAPSHOT_ONLY]
    expect(await request()).toEqual({ ok: false, status: 404 })
  })
})

describe('live-media gate — its own bucket', () => {
  it('answers 429 with the wait past the window, per credential', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 3 })
    const a = adminSession({ credentialId: 'a' })
    const b = adminSession({ credentialId: 'b' })
    for (let i = 0; i < 3; i += 1) expect(gate(a, `/${String(CAM)}/frame`, limiter).ok).toBe(true)
    const over = gate(a, `/${String(CAM)}/frame`, limiter)
    expect(over).toMatchObject({ ok: false, status: 429 })
    expect(over.ok === false && over.retryAfterSeconds).toBeGreaterThan(0)
    expect(gate(b, `/${String(CAM)}/frame`, limiter).ok).toBe(true)
  })

  it('is sized above the 120/min a device credential has elsewhere', () => {
    expect(LIVE_MEDIA_RATE.max).toBeGreaterThan(120)
  })
})

describe('liveMediaDeviceIdOf', () => {
  it('reads the first segment, with or without .jpg, and nothing else', () => {
    expect(liveMediaDeviceIdOf('/31/session')).toBe(31)
    expect(liveMediaDeviceIdOf('/31.jpg')).toBe(31)
    expect(liveMediaDeviceIdOf('/31')).toBe(31)
    expect(liveMediaDeviceIdOf('/031')).toBeNull()
    expect(liveMediaDeviceIdOf('/31.png')).toBeNull()
    expect(liveMediaDeviceIdOf('/31/../32')).toBe(31)
  })
})

describe('the data-plane branch of the hub (main.ts) — what it asks of a plane', () => {
  const input = (deviceGate: 'live-media' | undefined, rest: string) => ({
    deviceGate,
    principal: adminSession(),
    rest,
    lookup,
    limiter: createRateLimiter(LIVE_MEDIA_RATE),
    logger,
    addonId: 'stream-broker',
  })

  it('judges a live-media plane and refuses an unknown camera', () => {
    expect(gateLiveMediaPlane(input('live-media', `/${String(UNKNOWN)}/frame`))).toEqual({
      ok: false,
      status: 404,
    })
    expect(gateLiveMediaPlane(input('live-media', `/${String(CAM)}/frame`))).toEqual({
      ok: true,
      deviceId: CAM,
    })
  })

  it('does not judge a plane that declared no gate', () => {
    expect(gateLiveMediaPlane(input(undefined, `/${String(UNKNOWN)}/frame`))).toBeNull()
  })

  it('leaves the device-credential limiter off a gated plane and on every other', () => {
    const limiter = createRateLimiter(LIVE_MEDIA_RATE)
    expect(deviceLimiterFor('live-media', limiter)).toEqual({})
    expect(deviceLimiterFor(undefined, limiter)).toEqual({ deviceLimiter: limiter })
  })

  it('answers a refusal never cached, with its reason and the wait', () => {
    expect(liveMediaRefusalReply({ ok: false, status: 404 })).toEqual({
      status: 404,
      headers: { 'cache-control': 'no-store', 'x-live-refusal': 'not-found' },
      body: { error: 'Not found' },
    })
    expect(liveMediaRefusalReply({ ok: false, status: 429, retryAfterSeconds: 7 })).toEqual({
      status: 429,
      headers: {
        'cache-control': 'no-store',
        'x-live-refusal': 'rate-limited',
        'retry-after': '7',
      },
      body: { error: 'Too many requests', reason: 'rate-limited' },
    })
  })
})
