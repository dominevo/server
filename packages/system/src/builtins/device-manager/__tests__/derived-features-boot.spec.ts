/**
 * planning#754: the doorbell feature a composer claim carries must survive a
 * hub boot and a composer runner restart. A provider that is PENDING (claim
 * persisted, graft not registered) or UNKNOWN (the claims could not be read)
 * keeps its feature; only an ABSENT one (the claim is gone) loses it.
 */
import { CapabilityRegistry } from '@dominevo/server/system'
import type { IEventBus, IScopedLogger, SystemEvent } from '@dominevo/types'
import { COMPOSER_ADDON_ID, DeviceFeature, EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { asDevice, FakeDevice, type Harness, setup } from './device-manager-harness.js'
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

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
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

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30))
const NODES = (nodeId: string): boolean => nodeId === 'agent-a'

/** A camera whose persisted features carry the doorbell, with or without the composer's claim. */
async function firstBoot(withClaim: boolean): Promise<{ h: Harness; id: number }> {
  const { bus } = deliveringBus()
  const h = await setup({
    eventBus: bus,
    isNodeRegistered: NODES,
    capabilityRegistry: new CapabilityRegistry(logger()),
  })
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
  if (withClaim) {
    const claimed = await h.deviceState.claimFields({
      deviceId: dev.id,
      capName: 'doorbell',
      owner: 'blk-doorbell',
      mode: 'add',
      fields: ['pressed'],
      values: { pressed: false },
    })
    expect(claimed.ok).toBe(true)
  }
  return { h, id: dev.id }
}

/** The hub restarts: a new addon instance over what the previous one persisted. */
async function reboot(
  h: Harness,
  opts: { claimsUnreadable: boolean },
): Promise<{ h: Harness; bus: IEventBus; emitted: SystemEvent[] }> {
  const { bus, emitted } = deliveringBus()
  h.addonStoreUnreadable.current = opts.claimsUnreadable
  const persisted = {
    settings: h.settings,
    settingsStore: h.settingsStore,
    addonStoreUnreadable: h.addonStoreUnreadable,
  }
  const next = await setup({
    eventBus: bus,
    isNodeRegistered: NODES,
    capabilityRegistry: new CapabilityRegistry(logger()),
    persisted,
  })
  return { h: next, bus, emitted }
}

const featuresOf = async (h: Harness, id: number): Promise<unknown> =>
  (await readDeviceRow(h.settingsStore, id))['features']
const provisioned = (emitted: SystemEvent[]): number =>
  emitted.filter((e) => e.category === EventCategory.DeviceProvisioned).length

describe('derived features and a composed provider that is pending or unknown (planning#754)', () => {
  it('a persisted feature whose claim is gone is removed at boot (provider absent)', async () => {
    const { h: first, id } = await firstBoot(false)
    const { h, bus } = await reboot(first, { claimsUnreadable: false })
    bus.emit(bindingEvent(id, 'camera-info', 'native-registered', 'provider-hikvision'))
    await vi.waitFor(async () => {
      expect(await featuresOf(h, id)).toEqual([])
    })
  })

  it('a composer runner restart (graft down then up) drops nothing and announces nothing', async () => {
    const { h: first, id } = await firstBoot(true)
    const { h, bus, emitted } = await reboot(first, { claimsUnreadable: false })
    bus.emit(bindingEvent(id, 'camera-info', 'native-registered', 'provider-hikvision'))
    bus.emit(bindingEvent(id, 'doorbell', 'native-registered', COMPOSER_ADDON_ID))
    await settle()
    const before = provisioned(emitted)

    bus.emit(bindingEvent(id, 'doorbell', 'native-unregistered', COMPOSER_ADDON_ID))
    await settle()
    expect(await featuresOf(h, id)).toEqual([DeviceFeature.DoorbellButton])
    bus.emit(bindingEvent(id, 'doorbell', 'native-registered', COMPOSER_ADDON_ID))
    await settle()
    expect(await featuresOf(h, id)).toEqual([DeviceFeature.DoorbellButton])
    expect(provisioned(emitted)).toBe(before)
  })

  it('boot with the claims unreadable keeps the feature through the native settle and the late graft, announcing nothing', async () => {
    const { h: first, id } = await firstBoot(true)
    const { h, bus, emitted } = await reboot(first, { claimsUnreadable: true })
    const before = provisioned(emitted)

    // The device's own provider registers; the composer's claim cannot be read, so its cap is unbound.
    bus.emit(bindingEvent(id, 'camera-info', 'native-registered', 'provider-hikvision'))
    await settle()
    expect(await featuresOf(h, id)).toEqual([DeviceFeature.DoorbellButton])
    expect(provisioned(emitted)).toBe(before)

    bus.emit(bindingEvent(id, 'doorbell', 'native-registered', COMPOSER_ADDON_ID))
    await settle()
    expect(await featuresOf(h, id)).toEqual([DeviceFeature.DoorbellButton])
    expect(provisioned(emitted)).toBe(before)
  })
})
