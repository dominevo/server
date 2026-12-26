/**
 * `weather-forecast` (planning#1660) through the live router: the feature decides who reads, and
 * whose places are read comes from the session only.
 */
import { type GrantItem, WEATHER_VIEW_FEATURE } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => null,
  getLocation: () => null,
}
const REVOKED: GrantItem = { kind: 'feature', featureId: WEATHER_VIEW_FEATURE, effect: 'revoke' }

function person(...items: GrantItem[]): TrpcContext {
  return {
    ...makeCtx('user', { interactive: true, scopes: [{ type: 'grants', items }] }),
    deviceScopeLookup: lookup,
  }
}

function rig() {
  const seen: unknown[] = []
  const router = buildMountedCapRouterForTest('weather-forecast', () => ({
    listPlaces: async (input: unknown) => {
      seen.push(input)
      return []
    },
    getForecast: async (input: unknown) => {
      seen.push(input)
      return { state: 'home-not-set' }
    },
  }))
  return { seen, router }
}

describe('weather-forecast: who asks', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('an ordinary person reads by default, asking for the home with nothing said', async () => {
    const { seen, router } = rig()
    expect(await invokeProcedure(router, 'getForecast', person(), {})).toEqual({
      ok: true,
      value: { state: 'home-not-set' },
    })
    expect(seen).toEqual([
      expect.objectContaining({
        placeId: 'home',
        days: 16,
        hours: 48,
        caller: expect.objectContaining({ userId: 'user-user' }),
      }),
    ])
  })

  it('a person whose feature was revoked does not reach the provider', async () => {
    const { seen, router } = rig()
    for (const method of ['listPlaces', 'getForecast']) {
      expect((await invokeProcedure(router, method, person(REVOKED), {})).ok).toBe(false)
    }
    expect(seen).toEqual([])
  })

  it('a person changes neither the source nor the places of the house', async () => {
    const seen: string[] = []
    const reached = (method: string) => async () => {
      seen.push(method)
      return { ok: true }
    }
    const admin = buildMountedCapRouterForTest('weather-forecast-admin', () => ({
      setSource: reached('setSource'),
      addHousePlace: reached('addHousePlace'),
      renameHousePlace: reached('renameHousePlace'),
      removeHousePlace: reached('removeHousePlace'),
      removeUser: reached('removeUser'),
    }))
    const inputs = {
      setSource: { sourceId: null },
      addHousePlace: { name: 'Tower', latitude: 48.86, longitude: 2.29, timeZone: 'Europe/Paris' },
      renameHousePlace: { placeId: 'p', name: 'Tower' },
      removeHousePlace: { placeId: 'p' },
      removeUser: { userId: 'somebody-else' },
    }
    for (const [method, input] of Object.entries(inputs)) {
      expect((await invokeProcedure(admin, method, person(), input)).ok, method).toBe(false)
    }
    expect(seen).toEqual([])
    const removed = await invokeProcedure(
      admin,
      'removeHousePlace',
      makeCtx('admin', { interactive: true }),
      { placeId: 'p' },
    )
    expect([removed.ok, seen]).toEqual([true, ['removeHousePlace']])
  })

  it('naming somebody else changes nothing', async () => {
    const { seen, router } = rig()
    await invokeProcedure(router, 'listPlaces', person(), { caller: { userId: 'somebody-else' } })
    expect(seen).toEqual([
      expect.objectContaining({ caller: expect.objectContaining({ userId: 'user-user' }) }),
    ])
  })
})
