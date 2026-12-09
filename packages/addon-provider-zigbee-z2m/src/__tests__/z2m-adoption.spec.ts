import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  assertAdoptableType,
  buildProviderZigbeeZ2mAdoptionProvider,
} from '../provider-zigbee-z2m-adoption.js'
import { planZ2mDevice } from '../z2m-exposes.js'
import { contactSensorExposes } from './fixtures/z2m-fixtures.js'
import { recordingLogger } from './fakes.js'

function fixturePlan(): NonNullable<ReturnType<typeof planZ2mDevice>> {
  const planned = planZ2mDevice(contactSensorExposes)
  if (planned === null) throw new Error('fixture has no plan')
  return planned
}

const plan = fixturePlan()

function provider(firmware: boolean) {
  return buildProviderZigbeeZ2mAdoptionProvider({
    hasIntegration: async () => true,
    listIntegrations: async () => ['z2m-1'],
    discover: async () => [
      { id: '0x1', name: 'door', type: DeviceType.Sensor, online: true, plan, firmware },
    ],
    adopted: async () => new Map(),
    create: async () => 1,
    remove: async () => {},
    logger: recordingLogger(),
  })
}

describe('Zigbee2MQTT adoption candidates', () => {
  it('offers no separate firmware candidate; the device lists its firmware as a preview child', async () => {
    const page = await provider(true).listCandidates({
      integrationId: 'z2m-1',
      page: 1,
      pageSize: 50,
    })
    expect(page.candidates.some((c) => c.type === DeviceType.Update)).toBe(false)
    const door = page.candidates.find((c) => c.childNativeId === '0x1')
    expect(door?.children).toEqual([
      expect.objectContaining({
        childNativeId: '0x1#update',
        name: 'door firmware',
        type: DeviceType.Update,
        capabilities: ['update'],
      }),
    ])
  })

  it('lists no firmware child for a device without firmware updates', async () => {
    const page = await provider(false).listCandidates({
      integrationId: 'z2m-1',
      page: 1,
      pageSize: 50,
    })
    expect(page.candidates.some((c) => c.type === DeviceType.Update)).toBe(false)
    expect(page.candidates.find((c) => c.childNativeId === '0x1')?.children ?? []).toEqual([])
  })
})

describe('Zigbee2MQTT create guard', () => {
  it('refuses an Update device: the firmware is a child, never created on its own', () => {
    expect(() => assertAdoptableType(DeviceType.Update)).toThrow(/firmware is a child/)
  })
  it('lets every other type through', () => {
    expect(() => assertAdoptableType(DeviceType.Sensor)).not.toThrow()
    expect(() => assertAdoptableType(DeviceType.Gateway)).not.toThrow()
  })
})
