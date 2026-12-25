/**
 * The ids a controller keys an accessory on (planning#1548): the accessory id (aid) of what rides
 * a bridge, and the instance ids (iid) of services and characteristics. Asserted on the real
 * hap-nodejs and its files on disk; only the network is stubbed.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { Accessory, HAPStorage, Service, uuid } from '@homebridge/hap-nodejs'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deriveUsername,
  initHapStorage,
  publishStandalone,
  unpublishAccessory,
} from '../accessory-publisher.js'
import { NETWORK_UNSETTLED_RECHECK_MS } from '../announce-network.js'
import { BridgeHost } from '../bridge-host.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import { exposureOf, GATE, LAMP, SECOND, TestAddon } from './announce-addon-fixture.js'
import { RecordingLogger } from './hap-pairing-fixture.js'
import { rereadHapStorage, stubHapNetwork } from './hap-network-stub.js'

const PIN = '031-45-154'
/** HAP looks at the accessories again this long after one came or went. */
const HAP_CONFIGURATION_DEBOUNCE_MS = 1_000

const dir = mkdtempSync(path.join(tmpdir(), 'hap-ids-'))
const logger = new RecordingLogger()
let responders: ReturnType<typeof stubHapNetwork>
/** Each case its own bridge, so its own file. */
let bridgeUuid = ''
let bridges = 0

const switchNamed = (name: string): Accessory => {
  const accessory = new Accessory(name, uuid.generate(`stable-ids:${name}`))
  accessory.addService(Service.Switch, name)
  return accessory
}

const settle = () => vi.advanceTimersByTimeAsync(2 * HAP_CONFIGURATION_DEBOUNCE_MS)

const hostOf = (bind?: string) =>
  new BridgeHost({ displayName: 'Test Bridge', uuid: bridgeUuid, pincode: PIN, bind, logger })

const idsOf = (host: BridgeHost) =>
  Object.fromEntries(host.accessory?.bridgedAccessories.map((a) => [a.displayName, a.aid]) ?? [])

/** One life of the bridge, from what is on disk: its accessories one by one, then down. */
async function startWith(names: readonly string[]): Promise<Record<string, number | null>> {
  rereadHapStorage(dir)
  const host = hostOf()
  for (const name of names) await host.add(switchNamed(name))
  await settle()
  const ids = idsOf(host)
  await host.dispose()
  return ids
}

/** service / characteristic uuid -> iid. */
const iidsOf = (accessory: Accessory): Record<string, number | undefined> =>
  Object.fromEntries(
    accessory.services.flatMap((s) => [
      [s.UUID, s.iid],
      ...s.characteristics.map((c) => [`${s.UUID}|${c.UUID}`, c.iid]),
    ]),
  )

beforeAll(() => initHapStorage(dir))
beforeEach(() => {
  vi.useFakeTimers()
  responders = stubHapNetwork()
  bridges += 1
  bridgeUuid = uuid.generate(`stable-ids:bridge:${bridges}`)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the accessory ids of a bridge', () => {
  it('are the same over three starts', async () => {
    const first = await startWith(['Lamp', 'Plug', 'Lock'])
    expect(first).toEqual({ Lamp: 2, Plug: 3, Lock: 4 })
    expect(await startWith(['Lamp', 'Plug', 'Lock'])).toEqual(first)
    expect(await startWith(['Lamp', 'Plug', 'Lock'])).toEqual(first)
    expect(responders).toHaveBeenCalledTimes(3)
  })

  it('do not depend on the order the accessories arrive in', async () => {
    const first = await startWith(['Lamp', 'Plug', 'Lock'])
    expect(await startWith(['Lock', 'Lamp', 'Plug'])).toEqual(first)
    expect(await startWith(['Plug', 'Lock', 'Lamp'])).toEqual(first)
  })

  it('outlive a first publish that failed', async () => {
    const first = await startWith(['Lamp', 'Plug', 'Lock'])
    rereadHapStorage(dir)
    const host = hostOf()
    // Where a real refusal lands: after HAP assigned and stored the ids.
    responders.mockImplementationOnce(() => {
      throw new Error('no such interface')
    })
    await expect(host.add(switchNamed('Lock'))).rejects.toThrow('no such interface')
    for (const name of ['Lamp', 'Plug', 'Lock']) await host.add(switchNamed(name))
    await settle()
    expect(idsOf(host)).toEqual(first)
    await host.dispose()
  })

  it('are the ones an earlier version stored', async () => {
    // The file as the version before left it after its second start: ids with gaps.
    const mac = deriveUsername(bridgeUuid).replace(/:/g, '')
    HAPStorage.storage().setItemSync(`IdentifierCache.${mac}.json`, {
      cache: {
        '|nextAID': 9,
        [uuid.generate('stable-ids:Lamp')]: 2,
        [uuid.generate('stable-ids:Plug')]: 7,
        [uuid.generate('stable-ids:Lock')]: 8,
      },
    })
    expect(await startWith(['Lamp', 'Plug', 'Lock'])).toEqual({ Lamp: 2, Plug: 7, Lock: 8 })
    expect(await startWith(['Lamp', 'Plug', 'Lock'])).toEqual({ Lamp: 2, Plug: 7, Lock: 8 })
  })

  it('come back to an accessory that was away, and never go to another one', async () => {
    await startWith(['Lamp', 'Plug', 'Lock'])
    expect(await startWith(['Lamp', 'Fan'])).toEqual({ Lamp: 2, Fan: 5 })
    expect(await startWith(['Lock', 'Plug'])).toEqual({ Lock: 4, Plug: 3 })
    expect(await startWith(['Fan', 'Vent'])).toEqual({ Fan: 5, Vent: 6 })
  })
})

describe('the instance ids of services and characteristics', () => {
  it.each([
    'bridged',
    'standalone',
  ])('come back with a service that a start did not have (%s)', async (kind) => {
    const name = `Camera ${kind}`
    const start = async (withMotion: boolean) => {
      rereadHapStorage(dir)
      const accessory = new Accessory(name, uuid.generate(`stable-ids:${name}`))
      if (withMotion) accessory.addService(Service.MotionSensor, 'Motion')
      accessory.addService(Service.Switch, 'Siren')
      if (kind === 'standalone') {
        await publishStandalone(accessory, { pincode: PIN, port: 0, logger })
        const ids = iidsOf(accessory)
        await unpublishAccessory(accessory, logger)
        return ids
      }
      const host = hostOf()
      await host.add(accessory)
      await settle()
      const ids = iidsOf(accessory)
      await host.dispose()
      return ids
    }
    const whole = await start(true)
    const thin = await start(false)
    expect(Object.keys(thin).length).toBeLessThan(Object.keys(whole).length)
    expect(whole).toMatchObject(thin)
    expect(await start(true)).toEqual(whole)
  })
})

describe('a move to another network', () => {
  it('keeps the accessory id of every device and action on the bridge', async () => {
    rereadHapStorage(dir)
    const devices = ['7', '9', '11'].map((deviceId) => ({
      ...LAMP,
      deviceId,
      displayName: `Lamp ${deviceId}`,
    }))
    const addon = Object.assign(new TestAddon(), {
      bridgeIds: [HAP_DEFAULT_INSTANCE_ID],
      exposure: exposureOf(devices, [GATE]),
    })
    await addon.start()
    await settle()
    const before = addon.accessoryIds(HAP_DEFAULT_INSTANCE_ID)
    expect(Object.keys(before)).toHaveLength(4)

    addon.internal = `https://${SECOND}:4443`
    addon.networkChanged?.()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    await settle()
    expect(addon.accessoryIds(HAP_DEFAULT_INSTANCE_ID)).toEqual(before)
    expect(responders.mock.calls.map(([options]) => options?.interface)).toEqual([
      ['eth0'],
      ['eth1'],
    ])
    for (const dispose of addon.disposers) await dispose()
  })
})
