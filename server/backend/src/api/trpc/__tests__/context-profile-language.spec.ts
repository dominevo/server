import { type IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { Socket } from 'node:net'
import { getCatalogRegistry, resetCatalogRegistryForTests } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sessionHarness } from '../../../auth/__tests__/session-test-harness.js'
import { userManagementInternal } from '../../../auth/hub-sessions.js'
import {
  type ContextAddonRegistry,
  createTrpcContext,
  createWsTrpcContext,
  type TrpcContext,
  type WsContextAuth,
} from '../trpc.context.js'
import { createCallerFactory, protectedProcedure, trpcRouter } from '../trpc.middleware.js'

/**
 * The request language through the REAL `createTrpcContext`: the signed-in
 * user's profile language wins over the app's explicit lang and
 * Accept-Language (i18n 2.5); a signed-out request keeps the old order.
 */
function setup() {
  const h = sessionHarness([{ id: 'u-ann', username: 'ann', isAdmin: true, password: 'pw-ann-1' }])
  const authService: WsContextAuth = {
    verifyToken: (token) => {
      if (token !== 'jwt-ann') throw new Error('invalid signature')
      return { userId: 'u-ann', username: 'ann', isAdmin: true, sid: 's-1', scopes: [] }
    },
    verifyCredentialToken: () => {
      throw new Error('invalid signature')
    },
    checkSession: () => null,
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
  const requestWith = (headers: IncomingHttpHeaders): IncomingMessage => {
    const req = new IncomingMessage(new Socket())
    req.headers = headers
    return req
  }
  const contextOf = (headers: IncomingHttpHeaders) =>
    createTrpcContext(requestWith(headers), authService, registry)
  const socketOf = (connectionParams: Record<string, string>, headers: IncomingHttpHeaders = {}) =>
    createWsTrpcContext(
      { req: requestWith(headers), info: { connectionParams } },
      authService,
      registry,
    )
  const langOf = async (headers: IncomingHttpHeaders) => (await contextOf(headers)).lang
  return { h, langOf, contextOf, socketOf }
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

describe('the language of the app names', () => {
  beforeEach(() => {
    resetCatalogRegistryForTests()
    getCatalogRegistry().set('demo', 'it', { name: 'Nome' }, 'spec')
  })
  afterEach(() => resetCatalogRegistryForTests())

  const named = () => ({ label: { key: 'demo:name', fallback: 'Name' } })
  const createCaller = createCallerFactory(
    trpcRouter({
      apps: trpcRouter({ listApps: protectedProcedure.query(named) }),
      permissions: trpcRouter({ getCatalog: protectedProcedure.query(named) }),
    }),
  )
  /** `[apps.listApps, permissions.getCatalog]`, as one request reads them. */
  const read = async (ctx: TrpcContext) => {
    const caller = createCaller(ctx)
    const answers = [await caller.apps.listApps(), await caller.permissions.getCatalog()]
    return answers.map(({ label }) => label.fallback)
  }
  const ann = { authorization: 'Bearer jwt-ann' }
  const withProfile = async (profile: 'it' | 'en') => {
    const kit = setup()
    await userManagementInternal(kit.h.registry)?.language.set('u-ann', profile)
    return kit
  }

  it('is the one the app asks for, before the profile; the permissions keep the profile', async () => {
    const italian = await withProfile('it')
    expect(await read(await italian.contextOf({ ...ann, 'x-dominevo-lang': 'en' }))).toEqual([
      'Name',
      'Nome',
    ])
    const english = await withProfile('en')
    expect(await read(await english.contextOf({ ...ann, 'x-dominevo-lang': 'it' }))).toEqual([
      'Nome',
      'Name',
    ])
  })

  it('is the same over a socket, asked at the handshake', async () => {
    const { socketOf } = await withProfile('it')
    const token = 'jwt-ann'
    expect(await read(await socketOf({ token, lang: 'en' }))).toEqual(['Name', 'Nome'])
    expect(await read(await socketOf({ token }, { 'x-dominevo-lang': 'en' }))).toEqual([
      'Name',
      'Nome',
    ])
    expect(await read(await socketOf({ token, lang: 'xx' }))).toEqual(['Nome', 'Nome'])
    expect(await read(await socketOf({ token }))).toEqual(['Nome', 'Nome'])
  })

  it('is the one of the profile when the app asks for none, or for one the hub does not have', async () => {
    const { contextOf } = await withProfile('it')
    expect(await read(await contextOf(ann))).toEqual(['Nome', 'Nome'])
    expect(await read(await contextOf({ ...ann, 'x-dominevo-lang': 'xx' }))).toEqual([
      'Nome',
      'Nome',
    ])
  })

  it('is never the one of Accept-Language before the profile', async () => {
    const { contextOf } = await withProfile('it')
    const accept = { ...ann, 'accept-language': 'en' }
    expect(await read(await contextOf(accept))).toEqual(['Nome', 'Nome'])
    expect(await read(await contextOf({ ...accept, 'x-dominevo-lang': 'xx' }))).toEqual([
      'Nome',
      'Nome',
    ])
  })
})
