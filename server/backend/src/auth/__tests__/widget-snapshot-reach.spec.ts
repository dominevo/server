/**
 * The iPhone widget's device credential (the `phone` surface, which holds the `device-tiles`
 * grant) reads the snapshot media plane `/addon/snapshot/media/<id>.jpg` exactly as the paired
 * watch does (planning#1353): the plane declares `deviceExtension` and `deviceGate: 'live-media'`,
 * so the credential reaches it, and the gate then asks the OWNER's live-view question per camera.
 *
 * Disarm: drop `deviceExtension: true` from the plane target -> the "served" rows fail; make
 * `deviceCredentialScopes` omit DEVICE_EXTENSION_SCOPE -> they fail too.
 */
import type { UserScope } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it, vi } from 'vitest'
import { deviceCredentialScopes } from '../device-credential.js'
import {
  LIVE_MEDIA_RATE,
  authorizeAddonBearer,
  authorizeLiveMediaRequest,
  type AddonRouteTarget,
} from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import type { Principal } from '../credential-verifier.js'
import { fakeVerifier, mintedToken } from './fake-credential-verifier.js'

const SEEN = 31
const HIDDEN = 32
const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === SEEN || id === HIDDEN ? 'camera' : null),
  getLocation: () => null,
}
/** The snapshot media plane as `snapshot.addon.ts` declares it. */
const MEDIA_PLANE: AddonRouteTarget = {
  addonId: 'snapshot',
  method: 'GET',
  access: 'viewer',
  share: [],
  deviceExtension: true,
}
const logger = { warn: vi.fn() }

const ownerScopes: readonly UserScope[] = [
  { type: 'grants', items: [{ kind: 'device', deviceId: SEEN }] },
]

function credential(surface: 'phone' | 'watch'): Principal {
  const scopes = deviceCredentialScopes({ isAdmin: false, scopes: ownerScopes }, surface)
  return mintedToken(scopes, {
    deviceBinding: 7,
    liveViewOwner: { isAdmin: false, scopes: ownerScopes },
  })
}

async function read(surface: 'phone' | 'watch', id: number) {
  const p = credential(surface)
  const auth = await authorizeAddonBearer({
    bearer: 'b',
    verifier: fakeVerifier({ b: p }),
    target: MEDIA_PLANE,
    logger,
  })
  if (!auth.ok) return auth
  return authorizeLiveMediaRequest({
    principal: auth.principal,
    rest: `/${String(id)}.jpg`,
    lookup,
    limiter: createRateLimiter(LIVE_MEDIA_RATE),
    logger,
    addonId: 'snapshot',
  })
}

describe('the snapshot media plane and a device credential', () => {
  for (const surface of ['phone', 'watch'] as const) {
    it(`serves the ${surface} credential a camera its owner sees`, async () => {
      expect(await read(surface, SEEN)).toEqual({ ok: true, deviceId: SEEN })
    })
    it(`refuses the ${surface} credential a camera its owner does not see`, async () => {
      expect(await read(surface, HIDDEN)).toEqual({ ok: false, status: 404 })
    })
  }

  it('refuses a credential on a plane that does not declare deviceExtension', async () => {
    const auth = await authorizeAddonBearer({
      bearer: 'b',
      verifier: fakeVerifier({ b: credential('phone') }),
      target: { addonId: 'snapshot', method: 'GET', access: 'viewer', share: [] },
      logger,
    })
    expect(auth).toMatchObject({ ok: false, status: 401, reason: 'scope' })
  })
})
