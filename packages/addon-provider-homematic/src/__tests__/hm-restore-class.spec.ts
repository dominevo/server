/**
 * planning#1445: a container folded into its only actuator is stored with the ACTUATOR's type
 * (cover, switch, climate, lock). The restore finds a class by type, so without the row's
 * stable-id shape the folded device vanished at the next boot. These specs drive the provider's
 * REAL restore path (`onRestoreDevices`), with the CCU library not connected.
 */
import {
  type AddonContext,
  type DeviceConstructor,
  DeviceType,
  type IDevice,
  type SavedDevice,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { HomematicProviderAddon } from '../addon.js'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { hmChildDeviceClass } from '../devices/hm-child-class-factory.js'
import { isHmContainerStableId } from '../hm-container-stable-id.js'
import { ADDRESS, INTEGRATION_ID } from './hm-container-fold-harness.js'

interface Created {
  readonly stableId: string
  readonly Class: DeviceConstructor<IDevice>
}

/** The provider with a kernel that records what the restore asks it to create. */
class RestoreProbe extends HomematicProviderAddon {
  readonly created: Created[] = []
  private readonly fakeCtx: AddonContext

  constructor() {
    super()
    const created = this.created
    const logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      child: () => logger,
      withTags: () => logger,
    }
    // The restore touches `kernel.devices` and the logger only; widened at this one boundary.
    this.fakeCtx = {
      id: 'provider-homematic',
      logger,
      kernel: {
        devices: {
          getAll: async () => [],
          create: async (stableId: string, Class: DeviceConstructor<IDevice>) => {
            created.push({ stableId, Class })
            return { id: 1, stableId }
          },
        },
      },
    } as unknown as AddonContext
  }

  override get ctx(): AddonContext {
    return this.fakeCtx
  }

  restore(rows: readonly SavedDevice[]): Promise<unknown> {
    return this.onRestoreDevices(rows)
  }
}

const GATEWAY = `hm:${INTEGRATION_ID}:gateway`
const CONTAINER = `hm:${INTEGRATION_ID}:${ADDRESS}`
const ENTITY = `hm:${INTEGRATION_ID}:entity:${ADDRESS}:3#state`

function row(
  overrides: Partial<SavedDevice> & Pick<SavedDevice, 'stableId' | 'type'>,
): SavedDevice {
  return {
    id: 100,
    name: 'row',
    location: null,
    disabled: false,
    parentDeviceId: null,
    config: { address: ADDRESS, integrationId: INTEGRATION_ID, system: 'homematic' },
    ...overrides,
  }
}

describe('Homematic restore: a folded container is rebuilt as a container device', () => {
  for (const type of [DeviceType.Cover, DeviceType.Switch, DeviceType.Climate, DeviceType.Lock]) {
    it(`a ${type} row of the container shape`, async () => {
      const addon = new RestoreProbe()
      await addon.restore([row({ stableId: CONTAINER, type })])
      expect(addon.created).toEqual([{ stableId: CONTAINER, Class: HmContainerDevice }])
    })
  }

  it('a container that is still a container', async () => {
    const addon = new RestoreProbe()
    await addon.restore([row({ stableId: CONTAINER, type: DeviceType.Container })])
    expect(addon.created[0]?.Class).toBe(HmContainerDevice)
  })

  it('a standalone entity row keeps its own class, whatever its type', async () => {
    const addon = new RestoreProbe()
    await addon.restore([
      row({
        stableId: ENTITY,
        type: DeviceType.Switch,
        config: { system: 'homematic', integrationId: INTEGRATION_ID, hmEntityKey: 'state' },
      }),
    ])
    expect(addon.created).toEqual([{ stableId: ENTITY, Class: hmChildDeviceClass }])
  })

  it('an accessory child is left to its container', async () => {
    const addon = new RestoreProbe()
    await addon.restore([
      row({ id: 100, stableId: CONTAINER, type: DeviceType.Switch }),
      row({
        id: 101,
        stableId: `${CONTAINER}-events`,
        type: DeviceType.EventEmitter,
        parentDeviceId: 100,
      }),
      row({
        id: 102,
        stableId: `${CONTAINER}-sensor-${ADDRESS}:2`,
        type: DeviceType.Sensor,
        parentDeviceId: 100,
      }),
    ])
    expect(addon.created.map((entry) => entry.stableId)).toEqual([CONTAINER])
  })

  it('the gateway keeps the gateway class', async () => {
    const addon = new RestoreProbe()
    await addon.restore([
      row({
        stableId: GATEWAY,
        type: DeviceType.Gateway,
        config: { integrationId: INTEGRATION_ID },
      }),
    ])
    expect(addon.created[0]?.Class).not.toBe(HmContainerDevice)
    expect(addon.created).toHaveLength(1)
  })
})

describe('the stable-id shape of a container', () => {
  it('recognises a container, also when its address has a dash', () => {
    expect(isHmContainerStableId(CONTAINER)).toBe(true)
    expect(isHmContainerStableId(`hm:${INTEGRATION_ID}:HmIP-RCV-1`)).toBe(true)
    expect(isHmContainerStableId(`hm:${INTEGRATION_ID}:BidCoS-RF`)).toBe(true)
  })

  it('refuses the gateway, a standalone entity and every kind of child', () => {
    expect(isHmContainerStableId(GATEWAY)).toBe(false)
    expect(isHmContainerStableId(ENTITY)).toBe(false)
    for (const suffix of [
      'events',
      'update',
      'maint-battery-low',
      `act-${ADDRESS}:3`,
      `sensor-${ADDRESS}:2`,
    ]) {
      expect(isHmContainerStableId(`${CONTAINER}-${suffix}`)).toBe(false)
    }
    expect(isHmContainerStableId('matter:inst:123')).toBe(false)
  })
})
