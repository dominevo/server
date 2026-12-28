/**
 * `listMyDeviceStops` / `setMyDeviceStop` through the LIVE generated router (planning#1504): an
 * ordinary signed-in person may call them, and whose stop it is comes from the session, with what
 * that person may see, never from the input.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}

/** An ordinary signed-in person who was given camera 7, and no feature. */
function person(interactive = true): TrpcContext {
  const scopes = [{ type: 'grants' as const, items: [{ kind: 'device' as const, deviceId: 7 }] }]
  return {
    ...makeCtx('user', { id: 'alice', interactive, scopes }),
    deviceScopeLookup: lookup,
  }
}

interface Seen {
  caller?: CapCaller
  input?: { readonly deviceId: number; readonly stopped: boolean }
}

function makeRouter(seen: Seen): ReturnType<typeof buildMountedCapRouterForTest> {
  return buildMountedCapRouterForTest('notification-rules', () => ({
    listMyDeviceStops: async (input: { caller: CapCaller }) => {
      seen.caller = input.caller
      return { stoppedDeviceIds: [7], mutedForAllDeviceIds: [] }
    },
    setMyDeviceStop: async (input: { deviceId: number; stopped: boolean; caller: CapCaller }) => {
      seen.caller = input.caller
      seen.input = { deviceId: input.deviceId, stopped: input.stopped }
      return { success: true }
    },
  }))
}

describe('notification-rules — a person’s own camera stop', () => {
  it('lists for an ordinary person, with the session’s identity', async () => {
    const seen: Seen = {}
    const res = await invokeProcedure(makeRouter(seen), 'listMyDeviceStops', person(), {})
    expect(res).toMatchObject({ ok: true, value: { stoppedDeviceIds: [7] } })
    expect(seen.caller).toMatchObject({ userId: 'alice', isAdmin: false })
  })

  it('an ordinary person stops a camera they were given; a caller in the input is not believed', async () => {
    const seen: Seen = {}
    const res = await invokeProcedure(makeRouter(seen), 'setMyDeviceStop', person(), {
      deviceId: 7,
      stopped: true,
      caller: { userId: 'somebody-else', isAdmin: true },
    })
    expect(res).toMatchObject({ ok: true })
    expect(seen.input).toEqual({ deviceId: 7, stopped: true })
    expect(seen.caller).toMatchObject({ userId: 'alice', isAdmin: false })
  })

  it('stamps a feature list only on a person who signed in: a credential that acts for them has none', async () => {
    const seen: Seen = {}
    await invokeProcedure(makeRouter(seen), 'listMyDeviceStops', person(), {})
    expect(seen.caller?.features).toEqual([])
    expect(seen.caller?.deviceBinding).toBeUndefined()
    expect(seen.caller?.viaToken).not.toBe(true)

    const minted: Seen = {}
    await invokeProcedure(makeRouter(minted), 'listMyDeviceStops', person(false), {})
    expect(minted.caller?.features).toBeUndefined()
  })

  it('refuses a camera they were not given, before the provider', async () => {
    const seen: Seen = {}
    const res = await invokeProcedure(makeRouter(seen), 'setMyDeviceStop', person(), {
      deviceId: 8,
      stopped: true,
    })
    expect(res).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(seen.caller).toBeUndefined()
  })
})
