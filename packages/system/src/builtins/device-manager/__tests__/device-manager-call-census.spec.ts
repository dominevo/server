/**
 * The `device-manager` call census: who asks the owner what, per window.
 *
 * The settings door census names the STORE traffic device-manager causes and
 * stops there — every row is charged to `device-manager`, because that is who
 * asked the store. This one is a step upstream: it counts the cap calls that
 * made device-manager ask.
 */
import { describe, expect, it } from 'vitest'
import {
  createDeviceManagerCallCensus,
  DEVICE_MANAGER_CALL_OVERFLOW,
  DEVICE_MANAGER_CALL_UNSTAMPED,
  formatDeviceManagerCallWindow,
  withDeviceManagerCallCensus,
} from '../device-manager-call-census.js'

interface FakeProvider {
  readonly listAll: (input: object) => Promise<readonly number[]>
  readonly getDevice: (input: object) => Promise<object | null>
  readonly resolveDeviceOwnerSync: (deviceId: number) => string | null
  readonly label: string
}

function makeProvider(): { provider: FakeProvider; syncCalls: () => number } {
  let syncCalls = 0
  const provider: FakeProvider = {
    listAll: async () => [1, 2, 3],
    getDevice: async () => ({ id: 1 }),
    resolveDeviceOwnerSync: () => {
      syncCalls += 1
      return 'owner'
    },
    label: 'a plain member',
  }
  return { provider, syncCalls: () => syncCalls }
}

describe('device-manager call census', () => {
  it('counts calls and rows per method, caller and listing shape', async () => {
    const census = createDeviceManagerCallCensus()
    const { provider } = makeProvider()
    const counted = withDeviceManagerCallCensus(provider, census)

    await counted.listAll({ callerAddonId: 'automation', projection: 'slim' })
    await counted.listAll({ callerAddonId: 'automation', projection: 'slim' })
    await counted.listAll({ callerAddonId: 'ha-export' })
    await counted.listAll({ deviceIds: [1, 2], projection: 'slim' })
    await counted.listAll({ addonId: 'reolink' })
    await counted.getDevice({ callerAddonId: 'recorder', deviceId: 7 })

    const window = census.drain(10)
    expect(window.totalCalls).toBe(6)
    expect(window.top).toEqual([
      {
        method: 'listAll',
        shape: 'slim,fleet',
        caller: 'automation',
        calls: 2,
        rows: 6,
      },
      {
        method: 'listAll',
        shape: 'full,addon',
        caller: DEVICE_MANAGER_CALL_UNSTAMPED,
        calls: 1,
        rows: 3,
      },
      {
        method: 'listAll',
        shape: 'full,fleet',
        caller: 'ha-export',
        calls: 1,
        rows: 3,
      },
      {
        method: 'listAll',
        shape: 'slim,ids',
        caller: DEVICE_MANAGER_CALL_UNSTAMPED,
        calls: 1,
        rows: 3,
      },
      { method: 'getDevice', shape: '', caller: 'recorder', calls: 1, rows: 0 },
    ])
  })

  it('a drain starts the window again from zero', async () => {
    const census = createDeviceManagerCallCensus()
    const counted = withDeviceManagerCallCensus(makeProvider().provider, census)
    await counted.getDevice({ deviceId: 1 })

    expect(census.drain(5).totalCalls).toBe(1)
    expect(census.drain(5)).toEqual({
      top: [],
      totalCalls: 0,
      overflowCalls: 0,
      keys: 0,
    })
  })

  it('a call that rejects is still a call, and the rejection reaches the caller', async () => {
    const census = createDeviceManagerCallCensus()
    const counted = withDeviceManagerCallCensus(
      {
        getDevice: async (_input: object): Promise<object | null> => {
          throw new Error('no such device')
        },
      },
      census,
    )

    await expect(counted.getDevice({ callerAddonId: 'recorder' })).rejects.toThrow('no such device')
    expect(census.drain(5).top).toEqual([
      { method: 'getDevice', shape: '', caller: 'recorder', calls: 1, rows: 0 },
    ])
  })

  it('leaves the synchronous resolvers and plain members alone', () => {
    const census = createDeviceManagerCallCensus()
    const { provider, syncCalls } = makeProvider()
    const counted = withDeviceManagerCallCensus(provider, census)

    expect(counted.resolveDeviceOwnerSync(1)).toBe('owner')
    expect(counted.label).toBe('a plain member')
    expect(syncCalls()).toBe(1)
    expect(census.drain(5).totalCalls).toBe(0)
  })

  it('keys past the cap are folded into the overflow bucket, still counted', async () => {
    const census = createDeviceManagerCallCensus(2)
    const counted = withDeviceManagerCallCensus(makeProvider().provider, census)

    for (const caller of ['a', 'b', 'c', 'd']) await counted.getDevice({ callerAddonId: caller })

    const window = census.drain(10)
    expect(window.keys).toBe(2)
    expect(window.totalCalls).toBe(4)
    expect(window.overflowCalls).toBe(2)
    expect(window.top.map((r) => r.caller)).not.toContain(DEVICE_MANAGER_CALL_OVERFLOW)
  })

  it('formats one line with no values, only names and counts', async () => {
    const census = createDeviceManagerCallCensus()
    const counted = withDeviceManagerCallCensus(makeProvider().provider, census)
    await counted.listAll({
      callerAddonId: 'automation',
      projection: 'slim',
      deviceIds: [42],
    })
    await counted.getDevice({ deviceId: 4242 })

    const line = formatDeviceManagerCallWindow(census.drain(5))

    expect(line).toBe(
      'device-manager calls: 2 calls, 2 keys | listAll[slim,ids] automation 1x rows=3 | getDevice (unstamped) 1x',
    )
    expect(line).not.toContain('42')
  })
})
