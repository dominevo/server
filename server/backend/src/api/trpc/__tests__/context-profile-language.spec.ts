import { describe, expect, it } from 'vitest'
import { sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import { userManagementInternal } from '../../../auth/hub-sessions.js'
import type { AddonRegistryService } from '../../../core/addon/addon-registry.service.js'
import type { AuthService } from '../../../core/auth/auth.service.js'
import { createTrpcContext, type TrpcRequest } from '../trpc.context.js'

/**
 * The request language through the REAL `createTrpcContext`: the signed-in
 * user's profile language wins over the app's explicit lang and
 * Accept-Language (i18n 2.5); a signed-out request keeps the old order.
 */
function setup() {
  const h = sessionHarness([{ id: 'u-ann', username: 'ann', isAdmin: false, password: 'pw-ann-1' }])
  const fakeAuth = {
    verifyToken: (token: string) => {
      if (token !== 'jwt-ann') throw new Error('invalid signature')
      return {
        userId: 'u-ann',
        username: 'ann',
        isAdmin: false,
        sid: 's-1',
        scopes: [],
      }
    },
    checkSession: () => null,
  } as unknown as AuthService
  const registry = {
    getPersistedAncestors: () => [],
    getPersistedType: () => null,
    getPersistedLocation: () => null,
    getPersistedDeviceList: () => [],
    getCapabilityRegistry: () => h.registry,
  } as unknown as AddonRegistryService
  const langOf = async (headers: Record<string, string>) => {
    const req = { headers } as unknown as TrpcRequest
    return (await createTrpcContext(req, fakeAuth, registry)).lang
  }
  return { h, langOf }
}

describe('tRPC context request language', () => {
  it('the profile language wins over x-dominevo-lang and Accept-Language', async () => {
    const { h, langOf } = setup()
    await userManagementInternal(h.registry)?.language.set('u-ann', 'it')
    expect(
      await langOf({
        authorization: 'Bearer jwt-ann',
        'x-dominevo-lang': 'en',
        'accept-language': 'en',
      }),
    ).toBe('it')
  })

  it('without a chosen language the app lang still applies', async () => {
    const { langOf } = setup()
    expect(
      await langOf({
        authorization: 'Bearer jwt-ann',
        'x-dominevo-lang': 'it',
      }),
    ).toBe('it')
    expect(
      await langOf({
        authorization: 'Bearer jwt-ann',
        'accept-language': 'en',
      }),
    ).toBe('en')
  })

  it('a signed-out request never reads a profile', async () => {
    const { h, langOf } = setup()
    await userManagementInternal(h.registry)?.language.set('u-ann', 'it')
    expect(await langOf({ 'accept-language': 'en' })).toBe('en')
  })
})
