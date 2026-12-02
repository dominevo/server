/**
 * planning#754: a persisted feature whose provider has not registered since boot
 * is not removed by the boot settle (absence is not evidence, D49). It goes only
 * when its cap WAS bound in this process and is gone now.
 */
import type { IEventBus, SystemEvent } from '@dominevo/types'
import { COMPOSER_ADDON_ID, DeviceFeature, EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { asDevice, FakeDevice, setup } from './device-manager-harness.js'
import { readDeviceRow } from './settings-store-api.js'

type Handler = (event: SystemEvent) => void

function deliveringBus(): { bus: IEventBus; emitted: SystemEvent[] } {
  const handlers: Array<{ category: string; handler: Handler }> = []
  const emitted: SystemEvent[] = []
  const bus = {
    emit: (event: SystemEvent) => {
      emitted.push(event)
      for (const h of handlers) if (h.category === event.category) h.handler(event)
    },
    subscribe: (filter: { category: string }, handler: Handler) => {
      const entry = { category: filter.category, handler }
      handlers.push(entry)
      return () => {
        handlers.splice(handlers.indexOf(entry), 1)
      }
    },
    getRecent: () => [],
  } as unknown as IEventBus
  return { bus, emitted }
}

function bindingEvent(
  deviceId: number,
  capName: string,
  reason: 'native-registered' | 'native-unregistered',
  addonId: string,
): SystemEvent {
  return {
    id: `${deviceId}-${capName}-${reason}-${addonId}`,
    timestamp: new Date(),
    source: { type: 'device', id: deviceId },
    category: EventCategory.DeviceBindingsChanged,
    data: { deviceId, capName, reason, addonId, nodeId: 'agent-a' },
  } as SystemEvent
}

async function boot() {
  const { bus, emitted } = deliveringBus()
  const h = await setup({ eventBus: bus, isNodeRegistered: (nodeId) => nodeId === 'agent-a' })
  // First registration takes the driver's list as the stored set: the row a previous boot persisted.
  const dev = new FakeDevice('cam-615')
  h.registry.register('provider-hikvision', asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: 'provider-hikvision', stableId: 'cam-615' })
  await h.provider.registerDevice({
    addonId: 'provider-hikvision',
    stableId: 'cam-615',
    id: dev.id,
    type: 'camera',
    name: 'cam-615',
    parentDeviceId: null,
    features: [DeviceFeature.DoorbellButton],
    config: {},
  })
  const id = dev.id
  const features = async (): Promise<unknown> =>
    (await readDeviceRow(h.settingsStore, id))['features']
  const provisioned = (): number =>
    emitted.filter((e) => e.category === EventCategory.DeviceProvisioned).length
  return { bus, h, id, features, provisioned }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30))

describe('derived features and a provider that has not registered since boot (planning#754)', () => {
  it('keeps the persisted feature until the composer registers, with no DeviceProvisioned in between', async () => {
    const { bus, id, features, provisioned } = await boot()
    expect(await features()).toEqual([DeviceFeature.DoorbellButton])
    const before = provisioned()

    // The device's own provider registers a cap that grants no feature; the composer's is not there yet.
    bus.emit(bindingEvent(id, 'camera-info', 'native-registered', 'provider-hikvision'))
    await settle()
    expect(await features()).toEqual([DeviceFeature.DoorbellButton])
    expect(provisioned()).toBe(before)

    // The graft lands: nothing moves either.
    bus.emit(bindingEvent(id, 'doorbell', 'native-registered', COMPOSER_ADDON_ID))
    await settle()
    expect(await features()).toEqual([DeviceFeature.DoorbellButton])
    expect(provisioned()).toBe(before)
  })

  it('removes the feature when its provider was up and its binding is gone', async () => {
    const { bus, id, features } = await boot()
    // The device's own provider is up (a native cap bound), so the derive is not deferred.
    bus.emit(bindingEvent(id, 'camera-info', 'native-registered', 'provider-hikvision'))
    bus.emit(bindingEvent(id, 'doorbell', 'native-registered', COMPOSER_ADDON_ID))
    await settle()
    expect(await features()).toEqual([DeviceFeature.DoorbellButton])

    bus.emit(bindingEvent(id, 'doorbell', 'native-unregistered', COMPOSER_ADDON_ID))
    await vi.waitFor(async () => {
      expect(await features()).toEqual([])
    })
  })
})
