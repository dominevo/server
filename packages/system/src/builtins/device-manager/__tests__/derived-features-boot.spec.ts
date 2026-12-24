/**
 * planning#754: the doorbell feature a composer claim carries must survive a
 * hub boot and a composer runner restart. A provider that is PENDING (claim
 * persisted, graft not registered) or UNKNOWN (the claims could not be read)
 * keeps its feature. So does one that is merely not bound: a feature is
 * removed on a retraction, never on absence (planning#1510, D1238).
 */
import { CapabilityRegistry } from '@dominevo/server/system'
import type {
  EventFilter,
  IEventBus,
  IScopedLogger,
  KnownEventCategory,
  SystemEvent,
  TypedEventFilter,
  TypedSystemEvent,
} from '@dominevo/types'
import { COMPOSER_ADDON_ID, DeviceFeature, EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { asDevice, FakeDevice, type Harness, setup } from './device-manager-harness.js'
import { readDeviceRow } from './settings-store-api.js'

type Handler = (event: SystemEvent) => void

/** A bus that really delivers: the addon's own subscriptions are what is under test. */
class DeliveringBus implements IEventBus {
  readonly emitted: SystemEvent[] = []
  private readonly handlers: Array<{ categories: readonly string[]; handler: Handler }> = []

  emit<C extends KnownEventCategory>(event: TypedSystemEvent<C>): void
  emit(event: SystemEvent): void
  emit(event: SystemEvent): void {
    this.emitted.push(event)
    for (const h of this.handlers) if (h.categories.includes(event.category)) h.handler(event)
  }

  subscribe<C extends KnownEventCategory>(
    filter: TypedEventFilter<C>,
    handler: (event: TypedSystemEvent<C>) => void,
  ): () => void
  subscribe(filter: EventFilter, handler: Handler): () => void
  subscribe(filter: EventFilter, handler: Handler): () => void {
    const wanted = filter.category
    const entry = {
      categories: wanted === undefined ? [] : typeof wanted === 'string' ? [wanted] : [...wanted],
      handler,
    }
    this.handlers.push(entry)
    return () => {
      this.handlers.splice(this.handlers.indexOf(entry), 1)
    }
  }

  getRecent(): readonly SystemEvent[] {
    return []
  }
}

function deliveringBus(): { bus: IEventBus; emitted: SystemEvent[] } {
  const bus = new DeliveringBus()
  return { bus, emitted: bus.emitted }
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
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30))
const NODES = (nodeId: string): boolean => nodeId === 'agent-a'

async function registerDoorbellCamera(
  h: Harness,
  stableId: string,
  features: readonly string[] = [DeviceFeature.DoorbellButton],
): Promise<number> {
  const dev = new FakeDevice(stableId)
  h.registry.register('provider-hikvision', asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: 'provider-hikvision', stableId })
  await h.provider.registerDevice({
    addonId: 'provider-hikvision',
    stableId,
    id: dev.id,
    type: 'camera',
    name: stableId,
    parentDeviceId: null,
    features: [...features],
    config: {},
  })
  return dev.id
}

/** A camera whose persisted features carry the doorbell, with or without the composer's claim. */
async function firstBoot(
  withClaim: boolean,
  features?: readonly string[],
): Promise<{ h: Harness; id: number }> {
  const { bus } = deliveringBus()
  const h = await setup({
    eventBus: bus,
    isNodeRegistered: NODES,
    capabilityRegistry: new CapabilityRegistry(logger()),
  })
  const id = await registerDoorbellCamera(h, 'cam-615', features)
  if (withClaim) {
    const claimed = await h.deviceState.claimFields({
      deviceId: id,
      capName: 'doorbell',
      owner: 'blk-doorbell',
      mode: 'add',
      fields: ['pressed'],
      values: { pressed: false },
    })
    expect(claimed.ok).toBe(true)
  }
  return { h, id }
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
  it('a persisted feature whose claim is gone is kept at boot, and removed when its cap is retracted', async () => {
    const { h: first, id } = await firstBoot(false)
    const { h, bus } = await reboot(first, { claimsUnreadable: false })
    bus.emit(bindingEvent(id, 'camera-info', 'native-registered', 'provider-hikvision'))
    await settle()
    expect(await featuresOf(h, id)).toEqual([DeviceFeature.DoorbellButton])

    bus.emit(bindingEvent(id, 'doorbell', 'native-unregistered', COMPOSER_ADDON_ID))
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

  it('claims unreadable at boot, then readable: the deferred derive converges without a binding event', async () => {
    const { h: first, id: claimed } = await firstBoot(true)
    const late = await registerDoorbellCamera(first, 'cam-616', [])
    const { h, bus, emitted } = await reboot(first, { claimsUnreadable: true })
    // The late camera's own provider registers a cap; its settle is deferred while the claims are unknown.
    bus.emit(bindingEvent(late, 'ptz', 'native-registered', 'provider-hikvision'))
    await settle()
    expect(await featuresOf(h, late)).toEqual([])
    const before = provisioned(emitted)
    expect(await featuresOf(h, claimed)).toEqual([DeviceFeature.DoorbellButton])

    // The store answers again; the first read through the claims (here the exporters' bindings read)
    // loads the index, and that load re-runs the settles it deferred.
    h.addonStoreUnreadable.current = false
    const bound = await h.provider.getBindings({ deviceId: claimed })
    expect(bound.entries.map((e) => e.capName)).toContain('doorbell')
    await vi.waitFor(async () => {
      expect(await featuresOf(h, late)).toEqual([DeviceFeature.PanTiltZoom])
    })
    expect(await featuresOf(h, claimed)).toEqual([DeviceFeature.DoorbellButton])
    // Only the late camera changed.
    expect(provisioned(emitted) - before).toBe(1)
  })

  it('getBindings reports the composed cap when the boot-time claims read failed and the store is back', async () => {
    const { h: first, id } = await firstBoot(true)
    const { h } = await reboot(first, { claimsUnreadable: true })
    expect((await h.provider.getBindings({ deviceId: id })).entries.map((e) => e.capName)).toEqual(
      [],
    )
    h.addonStoreUnreadable.current = false
    expect(
      (await h.provider.getBindings({ deviceId: id })).entries.map((e) => e.capName),
    ).toContain('doorbell')
  })
})

describe('a composer claim is not the device provider (planning#1509)', () => {
  it('boot with a persisted claim and no provider registered yet keeps every stored feature and announces nothing', async () => {
    // The claim binds `doorbell` from boot, so the device already answers one cap
    // before its own provider has registered. That is "unknown", not "absent".
    const both = [DeviceFeature.DoorbellButton, DeviceFeature.PtzAutotrack]
    const { h: first, id } = await firstBoot(true, both)
    const { h, emitted } = await reboot(first, { claimsUnreadable: false })
    await settle()
    expect(await featuresOf(h, id)).toEqual(both)
    expect(provisioned(emitted)).toBe(0)
  })

  it('once the owner provider is online, a cap it does not serve keeps its feature until it is retracted; the claimed one stays', async () => {
    const both = [DeviceFeature.DoorbellButton, DeviceFeature.PtzAutotrack]
    const { h: first, id } = await firstBoot(true, both)
    const { h, bus } = await reboot(first, { claimsUnreadable: false })
    bus.emit(bindingEvent(id, 'camera-info', 'native-registered', 'provider-hikvision'))
    await settle()
    expect(await featuresOf(h, id)).toEqual(both)

    bus.emit(bindingEvent(id, 'ptz-autotrack', 'native-unregistered', 'provider-hikvision'))
    await vi.waitFor(async () => {
      expect(await featuresOf(h, id)).toEqual([DeviceFeature.DoorbellButton])
    })
  })
})
