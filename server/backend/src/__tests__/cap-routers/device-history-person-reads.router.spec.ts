/**
 * A signed-in person reads the recorded history of the devices they were granted, and of no other
 * (planning#1422). Proven through the mounted router, so by the check a real call meets: the
 * method's role lets a person in, and the person's grants must cover the `deviceId` the call names.
 *
 * The input is where this could leak, so each shape that names a second device is tried: another
 * id, a list, the nested ids of a batch, a text id. The provider must never see them. A series key
 * made up for another device passes this check, and is the provider's to answer with nothing:
 * `person-reads-one-device.spec.ts` in the device-history builtin.
 */
import type { GrantItem } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it, vi } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const MINE = 10
const MY_ACCESSORY = 11
const OTHER = 20
const OWNED_BY_ANOTHER = 30

const PARENT: ReadonlyMap<number, number> = new Map([[MY_ACCESSORY, MINE]])
const KNOWN: ReadonlySet<number> = new Set([MINE, MY_ACCESSORY, OTHER, OWNED_BY_ANOTHER])

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => {
    const parent = PARENT.get(id)
    return parent === undefined ? [] : [parent]
  },
  getType: (id) => (KNOWN.has(id) ? 'sensor' : null),
  getLocation: () => null,
  getOwner: (id) => (id === OWNED_BY_ANOTHER ? 'someone-else' : null),
}

const ONE_DEVICE: readonly GrantItem[] = [{ kind: 'device', deviceId: MINE }]

function person(items: readonly GrantItem[]): TrpcContext {
  return {
    ...makeCtx('user', { scopes: [{ type: 'grants', items: [...items] }] }),
    deviceScopeLookup: lookup,
  }
}

const WINDOW = { key: 'cap:temperature-sensor.value', from: 0, to: 1 } as const
const READS = [
  ['listSeries', {}],
  ['query', WINDOW],
] as const

function mounted() {
  const listSeries = vi.fn(async (_input: unknown) => [])
  const query = vi.fn(async (_input: unknown) => ({
    resolution: 'raw',
    series: [],
    truncated: false,
  }))
  const queryMany = vi.fn(async (_input: unknown) => ({ results: [] }))
  const router = buildMountedCapRouterForTest('device-history', () => ({
    listSeries,
    query,
    queryMany,
  }))
  return { router, provider: { listSeries, query, queryMany } }
}

describe('device-history: a person reads the devices they were granted', () => {
  it.each(READS)('%s answers for a granted device and for its accessory', async (method, rest) => {
    const { router, provider } = mounted()
    for (const deviceId of [MINE, MY_ACCESSORY]) {
      const result = await invokeProcedure(router, method, person(ONE_DEVICE), {
        deviceId,
        ...rest,
      })
      expect(result.ok, `${method}(${deviceId}): ${JSON.stringify(result)}`).toBe(true)
    }
    expect(provider[method]).toHaveBeenCalledTimes(2)
  })

  it.each(READS)('%s refuses a device that was not granted', async (method, rest) => {
    const { router, provider } = mounted()
    for (const [items, deviceId] of [
      [ONE_DEVICE, OTHER],
      [[], MINE],
      // Not known to the hub: nothing says it is theirs.
      [ONE_DEVICE, 99],
      // A personal device of someone else, whatever the grants say.
      [[{ kind: 'all-devices' }], OWNED_BY_ANOTHER],
    ] as const) {
      const result = await invokeProcedure(router, method, person(items), { deviceId, ...rest })
      expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    expect(provider[method]).not.toHaveBeenCalled()
  })

  it.each(
    READS,
  )('%s refuses alike a device out of reach and one that is not there', async (method, rest) => {
    const { router, provider } = mounted()
    // The hub's own mirror: the owner of a device it does not hold is not known, which is no owner.
    const deviceScopeLookup: DeviceScopeLookup = {
      ...lookup,
      getOwner: (id) => (KNOWN.has(id) ? (lookup.getOwner?.(id) ?? null) : undefined),
    }
    const NOT_THERE = 99
    const answerOf = async (deviceId: number, items = ONE_DEVICE) => {
      const ctx: TrpcContext = { ...person(items), deviceScopeLookup }
      const result = await invokeProcedure(router, method, ctx, { deviceId, ...rest })
      return JSON.stringify(result).replaceAll(String(deviceId), 'ID')
    }
    const notThere = await answerOf(NOT_THERE)
    expect(notThere).toContain('FORBIDDEN')
    expect(await answerOf(OTHER)).toBe(notThere)
    expect(await answerOf(OWNED_BY_ANOTHER)).toBe(notThere)
    const ALL: readonly GrantItem[] = [{ kind: 'all-devices' }]
    expect(await answerOf(OWNED_BY_ANOTHER, ALL)).toBe(await answerOf(NOT_THERE, ALL))
    expect(provider[method]).not.toHaveBeenCalled()
  })

  it.each(READS)('%s of several devices answers for each on its own', async (method, rest) => {
    const { router, provider } = mounted()
    const answered = await Promise.all(
      [MINE, OTHER, MY_ACCESSORY].map(async (deviceId) => {
        const input = { deviceId, ...rest }
        return (await invokeProcedure(router, method, person(ONE_DEVICE), input)).ok
      }),
    )
    expect(answered).toEqual([true, false, true])
    expect(provider[method]).toHaveBeenCalledTimes(2)
  })

  it.each(READS)('%s asks for a session', async (method, rest) => {
    const { router, provider } = mounted()
    const ctx: TrpcContext = { ...makeCtx('anonymous'), deviceScopeLookup: lookup }
    expect(await invokeProcedure(router, method, ctx, { deviceId: MINE, ...rest })).toMatchObject({
      ok: false,
      code: 'UNAUTHORIZED',
    })
    expect(provider[method]).not.toHaveBeenCalled()
  })

  it.each(READS)('%s takes no other way to name a device', async (method, rest) => {
    const { router, provider } = mounted()
    const inputs: readonly Record<string, unknown>[] = [
      { ...rest },
      { ...rest, deviceId: [MINE, OTHER] },
      { ...rest, deviceId: String(OTHER) },
      { ...rest, deviceIds: [OTHER] },
      { ...rest, subject: { kind: 'device', deviceId: OTHER } },
    ]
    for (const input of inputs) {
      const result = await invokeProcedure(router, method, person(ONE_DEVICE), input)
      expect(result.ok, JSON.stringify(input)).toBe(false)
    }
    expect(provider[method]).not.toHaveBeenCalled()
  })

  it('a second device beside the granted one never replaces it', async () => {
    // The router keeps unknown keys: that the provider ignores them is
    // `device-history/__tests__/person-reads-one-device.spec.ts`.
    const { router, provider } = mounted()
    for (const [method, rest] of READS) {
      const result = await invokeProcedure(router, method, person(ONE_DEVICE), {
        ...rest,
        deviceId: MINE,
        deviceIds: [OTHER],
        subject: { kind: 'device', deviceId: OTHER },
      })
      expect(result.ok, method).toBe(true)
      const seen = provider[method].mock.calls[0]?.[0]
      expect(seen).toMatchObject({ deviceId: MINE, caller: { isAdmin: false } })
    }
  })

  it('the batch hides its devices from the check, so it stays an administrator read', async () => {
    const { router, provider } = mounted()
    const batch = { items: [{ deviceId: MINE, key: WINDOW.key }], from: 0, to: 1 }
    expect(await invokeProcedure(router, 'queryMany', person(ONE_DEVICE), batch)).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(provider.queryMany).not.toHaveBeenCalled()
    expect((await invokeProcedure(router, 'queryMany', makeCtx('admin'), batch)).ok).toBe(true)
  })

  it.each(READS)('%s: an administrator reads every device, as before', async (method, rest) => {
    const { router } = mounted()
    for (const deviceId of [MINE, OTHER, OWNED_BY_ANOTHER]) {
      const ctx: TrpcContext = { ...makeCtx('admin'), deviceScopeLookup: lookup }
      expect((await invokeProcedure(router, method, ctx, { deviceId, ...rest })).ok).toBe(true)
    }
  })
})
