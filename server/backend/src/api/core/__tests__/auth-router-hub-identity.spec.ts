import {
  clearProcessHubIdentity,
  type HubIdentity,
  setProcessHubIdentity,
  staticJwtSigningKey,
} from '@dominevo/server/system'
import { HubPublicIdentitySchema, SignedInHubIdentitySchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthService } from '../../../core/auth/auth.service.js'
import type { HubArrivals } from '../../health/hub-arrivals.js'
import { createAuthRouter } from '../auth.router.js'

/** `auth.getHubIdentity`: an app that is signed in reads the public half of the hub's identity key. */

const IDENTITY: HubIdentity = {
  keyId: '0123456789abcdef',
  fingerprint: '0123456789abcdef'.repeat(4),
  publicKeySpki: `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE${'A'.repeat(86)}`,
  retired: ['fedcba9876543210'],
  sign: () => 'unused',
}

const PERSON = { id: 'u1', username: 'alice', role: 'user', isAdmin: false }

function arrivals(homeThroughGateway: boolean | undefined): HubArrivals {
  return {
    of: vi.fn(() => ({ via: null, sharedBy: null })),
    homeThroughGateway: () => homeThroughGateway,
    stop: () => undefined,
  }
}

function caller(user: typeof PERSON | null, hubArrivals?: HubArrivals) {
  const auth = new AuthService(
    { get: () => undefined, update(): void {} } as never,
    undefined,
    staticJwtSigningKey('hub-identity-spec'),
  )
  const router = createAuthRouter(
    auth,
    { getSingleton: () => null } as never,
    null,
    undefined,
    undefined,
    null,
    {
      ...(hubArrivals !== undefined ? { hubArrivals } : {}),
    },
  )
  return router.createCaller({
    user,
    req: { headers: {}, socket: { remoteAddress: '192.168.1.20' } },
  } as never)
}

afterEach(() => clearProcessHubIdentity())

describe('auth.getHubIdentity', () => {
  it('gives a signed-in person the public half, and nothing else', async () => {
    setProcessHubIdentity({ state: 'ready', identity: IDENTITY })
    const answer = await caller(PERSON).getHubIdentity()
    expect(answer).toEqual({
      v: 1,
      keyId: IDENTITY.keyId,
      alg: 'ES256',
      publicKeySpki: IDENTITY.publicKeySpki,
      retired: [{ keyId: 'fedcba9876543210' }],
    })
    expect(HubPublicIdentitySchema.safeParse(answer).success).toBe(true)
  })

  it.each([
    true,
    false,
  ])('says whether calls from home come through a gateway: %s', async (seen) => {
    setProcessHubIdentity({ state: 'ready', identity: IDENTITY })
    const hubArrivals = arrivals(seen)
    const answer = await caller(PERSON, hubArrivals).getHubIdentity()
    expect(SignedInHubIdentitySchema.strict().parse(answer).homeThroughGateway).toBe(seen)
    expect(HubPublicIdentitySchema.strict().safeParse(answer).success).toBe(false)
    expect(hubArrivals.of).toHaveBeenCalledTimes(1)
  })

  it('leaves it out while no call from home was seen', async () => {
    setProcessHubIdentity({ state: 'ready', identity: IDENTITY })
    const answer = await caller(PERSON, arrivals(undefined)).getHubIdentity()
    expect(answer).not.toHaveProperty('homeThroughGateway')
  })

  it('answers null while the key cannot be read', async () => {
    expect(await caller(PERSON).getHubIdentity()).toBeNull()
  })

  it('is for a signed-in caller', async () => {
    setProcessHubIdentity({ state: 'ready', identity: IDENTITY })
    await expect(caller(null).getHubIdentity()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
