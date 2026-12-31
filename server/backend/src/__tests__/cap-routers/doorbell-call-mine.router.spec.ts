/**
 * `doorbellCall.getMine` / `setMine` through the LIVE generated router, on the real provider: an
 * ordinary signed-in person may call them for a doorbell they were given, and still not the
 * administrator's two methods.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { DoorbellCallEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildDoorbellCallProvider } from '../../../../../packages/system/src/builtins/personal-devices/call/doorbell-call-provider.js'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}

/** An ordinary person who was given camera 7, and no feature. */
function person(interactive = true): TrpcContext {
  const scopes = [{ type: 'grants' as const, items: [{ kind: 'device' as const, deviceId: 7 }] }]
  return {
    ...makeCtx('user', { id: 'alice', interactive, scopes }),
    deviceScopeLookup: lookup,
  }
}

function makeRouter(): {
  readonly router: ReturnType<typeof buildMountedCapRouterForTest>
  readonly entries: () => readonly DoorbellCallEntry[]
} {
  let entries: readonly DoorbellCallEntry[] = []
  const provider = buildDoorbellCallProvider({
    logger: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      child() {
        return this
      },
      withTags() {
        return this
      },
    },
    store: {
      read: () => ({ kind: 'none' }),
      write: async (_id, setting) => {
        entries = setting.entries
      },
      exclusive: (_id, task) => task(),
      readLoaded: async () => entries,
    },
    cameraOf: async () => 7,
    phones: () => [{ deviceId: 31, userId: 'alice', name: 'First' }],
    users: async () => [],
    canRing: async () => true,
    ownerOf: async () => 'alice',
    boundCaps: async () => ['doorbell'],
    usersWhoSeeDevice: async (_id, userIds) => [...userIds],
  })
  return {
    router: buildMountedCapRouterForTest('doorbell-call', () => provider),
    entries: () => entries,
  }
}

describe('doorbell-call — a person’s own phones', () => {
  it('an ordinary person reads and chooses their own; a caller in the input is not believed', async () => {
    const world = makeRouter()
    expect(await invokeProcedure(world.router, 'getMine', person(), { deviceId: 7 })).toMatchObject(
      { ok: true, value: { supported: true, phones: [{ deviceId: 31, mode: 'off' }] } },
    )
    const res = await invokeProcedure(world.router, 'setMine', person(), {
      deviceId: 7,
      phoneId: 31,
      mode: 'call',
      caller: { userId: 'somebody-else', isAdmin: true, interactive: true },
    })
    expect(res).toMatchObject({ ok: true, value: { phones: [{ mode: 'call' }] } })
    expect(res).not.toHaveProperty('value.status')
    expect(world.entries()).toEqual([{ recipient: 'device:31', mode: 'call' }])
  })

  it('answers a refusal as the refusal', async () => {
    const res = await invokeProcedure(makeRouter().router, 'setMine', person(), {
      deviceId: 7,
      phoneId: 99,
      mode: 'call',
    })
    expect(res).toMatchObject({ ok: true, value: { status: 'refused', reason: 'not-yours' } })
  })

  it('refuses a doorbell they were not given, and a credential that is no person', async () => {
    const world = makeRouter()
    expect(await invokeProcedure(world.router, 'getMine', person(), { deviceId: 8 })).toMatchObject(
      { ok: false, code: 'FORBIDDEN' },
    )
    expect(
      await invokeProcedure(world.router, 'setMine', person(false), {
        deviceId: 7,
        phoneId: 31,
        mode: 'call',
      }),
    ).toMatchObject({ ok: false })
    expect(world.entries()).toEqual([])
  })

  it('still refuses them the administrator methods', async () => {
    const world = makeRouter()
    expect(
      await invokeProcedure(world.router, 'getOptions', person(), { deviceId: 7 }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(
      await invokeProcedure(world.router, 'setSettings', person(), {
        deviceId: 7,
        settings: { entries: [] },
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})
