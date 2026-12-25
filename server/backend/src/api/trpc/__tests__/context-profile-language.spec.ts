import { type IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import { sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import { userManagementInternal } from '../../../auth/hub-sessions.js'
import {
  type ContextAddonRegistry,
  createTrpcContext,
  type HubCredentialVerifierDeps,
} from '../trpc.context.js'

/**
 * The request language through the REAL `createTrpcContext`: the signed-in
 * user's profile language wins over the app's explicit lang and
 * Accept-Language (i18n 2.5); a signed-out request keeps the old order.
 */
function setup() {
  const h = sessionHarness([{ id: 'u-ann', username: 'ann', isAdmin: false, password: 'pw-ann-1' }])
  const authService: HubCredentialVerifierDeps['authService'] = {
    verifyToken: (token) => {
      if (token !== 'jwt-ann') throw new Error('invalid signature')
      return { userId: 'u-ann', username: 'ann', isAdmin: false, sid: 's-1', scopes: [] }
    },
    verifyCredentialToken: () => {
      throw new Error('invalid signature')
    },
  }
  const registry: ContextAddonRegistry = {
    getPersistedAncestors: () => [],
    getPersistedType: () => null,
    getPersistedLocation: () => null,
    getPersistedAreaId: () => null,
    getPersistedAreas: () => [],
    getPersistedOwner: () => null,
    getPersistedGrantees: () => [],
    isPersistedDeviceAbsent: () => false,
    getPersistedDeviceList: () => [],
    getCapabilityRegistry: () => h.registry,
  }
  const langOf = async (headers: IncomingHttpHeaders) => {
    const req = new IncomingMessage(new Socket())
    req.headers = headers
    return (await createTrpcContext(req, authService, registry)).lang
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
