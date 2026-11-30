/**
 * The generated cap routers refuse in a coded way (D863, D1111): an operator
 * who asked for Italian reads the Italian sentence, an English request reads
 * the same English text as before, and the route diagnostics a CapRouteError
 * carries are still on the payload.
 */
import { describe, expect, it } from 'vitest'
import { TRPCError } from '@trpc/server'
import { formatTrpcError } from '../../api/trpc/cap-route-error-formatter.js'
import {
  createCapRouter_lockControl,
  requireCapProvider,
} from '../../api/trpc/generated-cap-routers.js'
import { createCallerFactory } from '../../api/trpc/trpc.middleware.js'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'

function shapeFor(error: TRPCError): Parameters<typeof formatTrpcError>[0]['shape'] {
  return { message: error.message, code: -32603, data: { code: error.code, httpStatus: 412 } }
}

function thrownBy(fn: () => unknown): TRPCError {
  try {
    fn()
  } catch (error) {
    if (error instanceof TRPCError) return error
  }
  throw new Error('expected a TRPCError')
}

describe('generated cap routers: coded refusals', () => {
  it('translates "provider not available" and keeps the route diagnostics', () => {
    const error = thrownBy(() => requireCapProvider('camera-ptz', () => null))
    const it = formatTrpcError({ error, shape: shapeFor(error), ctx: { lang: 'it' } })
    expect(it.message).toBe('Il provider della capability "camera-ptz" non è disponibile')
    expect(it.data.i18n).toEqual({
      code: 'cap.provider-not-available',
      params: { cap: 'camera-ptz' },
    })
    expect(it.data.capRouteReason).toBe('no-provider')
    const en = formatTrpcError({ error, shape: shapeFor(error), ctx: { lang: 'en' } })
    expect(en.message).toBe('Capability "camera-ptz" provider not available')
  })

  it('translates a method the provider does not implement, through the real router', async () => {
    const ctx = (lang: 'en' | 'it'): TrpcContext => ({
      user: {
        id: 'u',
        username: 'u',
        isAdmin: true,
        isApiKey: false,
        permissions: { isAdmin: true, allowedProviders: '*', allowedDevices: {} },
        scopes: ['*'],
      },
      lang,
    })
    const router = createCapRouter_lockControl(() => ({
      getStatus: async () => ({ state: 'locked' }),
      lock: async () => undefined,
      unlock: async () => undefined,
    }))
    const caller = createCallerFactory(router)
    const failure = await caller(ctx('it'))
      .open({ deviceId: 1 })
      .then(
        () => null,
        (error: unknown) => error,
      )
    expect(failure).toBeInstanceOf(TRPCError)
    if (!(failure instanceof TRPCError)) return
    expect(failure.code).toBe('NOT_IMPLEMENTED')
    const it = formatTrpcError({ error: failure, shape: shapeFor(failure), ctx: { lang: 'it' } })
    expect(it.message).toBe('Il provider della capability "lock-control" non implementa "open"')
    const en = formatTrpcError({ error: failure, shape: shapeFor(failure), ctx: { lang: 'en' } })
    expect(en.message).toBe('Capability "lock-control" provider does not implement "open"')
  })
})
