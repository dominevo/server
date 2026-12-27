/** A network client says where it is and since when it is there, not when it was last read. */
import { DeviceType, type PresenceStatus } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UnifiFeatureDevice } from '../devices/unifi-feature-device.js'
import type { UnifiClientSnapshot } from '../unifi-client-contract.js'
import { unifiControllers } from '../unifi-node-resolver.js'
import { featureContext } from './unifi-feature-context.js'

const MAC = '02:00:00:00:00:01'
const MINUTE_MS = 60_000
const START = 1_000_000_000

let client: UnifiClientSnapshot | null = null

const snapshot = (connected: boolean, ip = '192.0.2.10'): UnifiClientSnapshot => ({
  mac: MAC,
  hostname: 'phone',
  ip,
  connected,
  online: true,
})

async function tracker(restored?: PresenceStatus) {
  const { ctx } = featureContext({
    type: DeviceType.Presence,
    persistedConfig: { kind: 'presence', integrationId: 'u1', mac: MAC },
    ...(restored && { initialRuntimeState: { presence: restored } }),
  })
  const device = new UnifiFeatureDevice(ctx)
  await device.onActivate()
  return {
    status: () => device.runtimeState.getCapState<PresenceStatus>('presence'),
    /** The controller is read `ms` later. */
    readAfter: (ms: number, next: UnifiClientSnapshot) => {
      vi.setSystemTime(Date.now() + ms)
      client = next
      unifiControllers.emitSnapshot('u1')
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['Date'] })
  client = null
  vi.spyOn(unifiControllers, 'getClient').mockImplementation(() => client)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  unifiControllers.clear()
})

describe('the presence of a UniFi client', () => {
  it('keeps the time of the last change over the reads that change nothing', async () => {
    const { status, readAfter } = await tracker()
    readAfter(MINUTE_MS, snapshot(true))
    readAfter(MINUTE_MS, snapshot(false))
    const left = Date.now()
    expect(status()).toMatchObject({ state: 'not_home', lastChangedAt: left })
    readAfter(MINUTE_MS, snapshot(false))
    readAfter(MINUTE_MS, snapshot(false, '192.0.2.11'))
    expect(status()).toMatchObject({ location: '192.0.2.11', lastChangedAt: left })
    readAfter(MINUTE_MS, snapshot(true))
    expect(status()).toMatchObject({ state: 'home', lastChangedAt: Date.now() })
  })

  it('is not known before the first answer, which does not say since when', async () => {
    const { status, readAfter } = await tracker()
    expect(status()?.state).toBe('unknown')
    readAfter(MINUTE_MS, snapshot(false))
    expect(status()).toMatchObject({ state: 'not_home', lastChangedAt: 0 })
  })

  it('goes on from where it was after a restart', async () => {
    const before = { state: 'not_home', location: null, gps: null, lastChangedAt: START - 5 }
    const { status, readAfter } = await tracker(before)
    expect(status()).toEqual(before)
    readAfter(MINUTE_MS, snapshot(false))
    expect(status()?.lastChangedAt).toBe(START - 5)
  })
})
