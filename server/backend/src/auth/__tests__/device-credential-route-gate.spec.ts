/**
 * A device credential reaches ONLY the data planes that declare `deviceExtension`
 * (planning#1285), and a refusal says why so the native extension never loops.
 *
 *   - the declaring plane serves it; a plane that does not, a control route and an admin plane
 *     refuse it with a 401 whose reason is `scope`;
 *   - a person's session and an admin never get the extension scope's reach by accident: the
 *     declaration alone does not widen anyone else;
 *   - a dead token carries the verifier's reason in the 401;
 *   - past its rate limit the credential is answered 429 with the wait, and the line is tagged
 *     with the device.
 *
 * Disarm checks:
 *   - drop the `scopesAllowDeviceExtension` branch of `authorizeAddonRoute` → the declaring plane
 *     refuses the token (no other grant opens it) and the "serves" row fails;
 *   - let that branch ignore `target.deviceExtension` → the undeclared plane serves it;
 *   - drop the `reason: 'scope'` mapping → the refusal rows lose their reason;
 *   - drop the limiter check → the 429 row passes through.
 */
import { DEVICE_EXTENSION_SCOPE } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { authorizeAddonBearer, type AddonRouteTarget } from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import type { CredentialVerifier, Principal } from '../credential-verifier.js'
import { adminSession, mintedToken, personSession } from './fake-credential-verifier.js'

const DEVICE_TOKEN: Principal = mintedToken(
  [
    DEVICE_EXTENSION_SCOPE,
    { type: 'capability', target: 'camera-controls', access: ['view', 'create'] },
  ],
  { deviceBinding: 31, credentialId: 'tok-device' },
)

const PLANE: AddonRouteTarget = {
  addonId: 'provider-personal-devices',
  method: 'GET',
  access: 'viewer',
  share: [],
  deviceExtension: true,
}
const UNDECLARED_PLANE: AddonRouteTarget = { ...PLANE, deviceExtension: false }
const ADMIN_PLANE: AddonRouteTarget = { ...PLANE, access: 'admin' }

function verifier(
  principals: Record<string, Principal>,
  reasons: Record<string, 'revoked' | 'rotated' | 'expired'> = {},
): CredentialVerifier {
  return {
    verify: async (bearer) =>
      bearer === undefined || bearer === null ? null : (principals[bearer] ?? null),
    refusalOf: async (bearer) =>
      bearer === undefined || bearer === null ? null : (reasons[bearer] ?? null),
  }
}

const logger = { warn: vi.fn() }

async function gate(
  bearer: string,
  target: AddonRouteTarget,
  extra: Partial<Parameters<typeof authorizeAddonBearer>[0]> = {},
) {
  return authorizeAddonBearer({
    bearer,
    verifier: verifier(
      { device: DEVICE_TOKEN, admin: adminSession(), person: personSession() },
      { 'dead-rotated': 'rotated', 'dead-revoked': 'revoked', 'dead-expired': 'expired' },
    ),
    target,
    logger,
    ...extra,
  })
}

describe('a device credential on a data plane', () => {
  it('is served by a plane that declares deviceExtension', async () => {
    const out = await gate('device', PLANE)
    expect(out.ok).toBe(true)
    if (out.ok) expect(out.principal.deviceBinding).toBe(31)
  })

  it('is refused 401 `scope` by a plane that does not declare it, and by an admin plane', async () => {
    for (const target of [UNDECLARED_PLANE, ADMIN_PLANE]) {
      expect(await gate('device', target)).toMatchObject({
        ok: false,
        status: 401,
        reason: 'scope',
      })
    }
  })

  it('does not change what a person or an admin reaches on the same planes', async () => {
    expect((await gate('person', PLANE)).ok).toBe(true)
    expect((await gate('person', UNDECLARED_PLANE)).ok).toBe(true)
    expect((await gate('admin', ADMIN_PLANE)).ok).toBe(true)
  })
})

describe('a dead device credential', () => {
  it.each(['rotated', 'revoked', 'expired'] as const)('answers 401 with reason %s', async (why) => {
    expect(await gate(`dead-${why}`, PLANE)).toEqual({
      ok: false,
      status: 401,
      error: 'Invalid token',
      reason: why,
    })
  })

  it('answers a plain 401 for a token nobody knows', async () => {
    expect(await gate('stranger', PLANE)).toEqual({
      ok: false,
      status: 401,
      error: 'Invalid token',
    })
  })
})

describe('the device credential rate limit', () => {
  it('answers 429 past the limit, per token, and tags the line with the device', async () => {
    const deviceLimiter = createRateLimiter({ windowMs: 60_000, max: 2 })
    await gate('device', PLANE, { deviceLimiter })
    await gate('device', PLANE, { deviceLimiter })
    const third = await gate('device', PLANE, { deviceLimiter })
    expect(third).toMatchObject({ ok: false, status: 429 })
    expect(third.ok === false && third.retryAfterSeconds).toBeGreaterThan(0)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('rate limit'),
      expect.objectContaining({ tags: { deviceId: 31 } }),
    )
    // Another credential, and a person, are not charged against it.
    expect((await gate('person', PLANE, { deviceLimiter })).ok).toBe(true)
  })
})
