/**
 * planning#1510: a device's stored features follow an APPLIED node manifest,
 * not only the binding events. A UDS `register` / `updateCaps` changes what the
 * cluster registry holds for a device without any event, and the event that
 * does travel may be dropped (D8) or arrive before the manifest it describes.
 *
 * The cluster view here is the REAL `HubNodeRegistry`; the fake around it does
 * what the hub does when it applies a manifest: it tells the listeners what
 * the manifest changed, and says whether a removal came from the same live
 * process (one incarnation) or from a restart.
 */
import { CapabilityRegistry } from '@dominevo/server/system'
import type {
  ClusterNativeCapsListener,
  EventFilter,
  IEventBus,
  IScopedLogger,
  KnownEventCategory,
  SystemEvent,
  TypedEventFilter,
  TypedSystemEvent,
} from '@dominevo/types'
import { DeviceFeature, EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { HubNodeRegistry } from '../../../kernel/moleculer/node-registry.js'
import { asDevice, FakeDevice, type Harness, setup } from './device-manager-harness.js'
import { readDeviceRow } from './settings-store-api.js'

type Handler = (event: SystemEvent) => void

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

const ADDON = 'provider-hikvision'
const CHILD = `hub/${ADDON}`

/** The hub's side of a child runner: the registry, and the manifests it applies. */
class FakeCluster {
  readonly registry = new HubNodeRegistry()
  private readonly listeners = new Set<ClusterNativeCapsListener>()
  private incarnationOf = new Map<string, number>()

  readonly kernel = {
    listClusterNativeCapsForDevice: (deviceId: number) =>
      this.registry.listNativeCapEntriesForDevice(deviceId),
    onClusterNativeCapsChanged: (listener: ClusterNativeCapsListener) => {
      this.listeners.add(listener)
      return () => {
        this.listeners.delete(listener)
      }
    },
  }

  /** The child `incarnation` sends its complete native-cap set for `deviceId`. */
  applyManifest(deviceId: number, capNames: readonly string[], incarnation: number): void {
    const previous = this.incarnationOf.get(CHILD)
    const delta = this.registry.registerNode({
      nodeId: CHILD,
      addons: [{ addonId: ADDON, capabilities: [] }],
      nativeCaps: capNames.map((capName) => ({ capName, addonId: ADDON, deviceIds: [deviceId] })),
    })
    this.incarnationOf.set(CHILD, incarnation)
    if (delta.added.length === 0 && delta.removed.length === 0) return
    for (const listener of this.listeners) {
      listener({ nodeId: CHILD, ...delta, removalConfirmed: previous === incarnation })
    }
  }

  /** The child process went away: the registry forgets it, and nobody is told. */
  childGone(): void {
    this.registry.removeNode(CHILD)
    this.incarnationOf.delete(CHILD)
  }
}

function bindingEvent(
  deviceId: number,
  capName: string,
  reason: 'native-registered' | 'native-unregistered',
): SystemEvent {
  return {
    id: `${deviceId}-${capName}-${reason}`,
    timestamp: new Date(),
    source: { type: 'device', id: deviceId },
    category: EventCategory.DeviceBindingsChanged,
    data: { deviceId, capName, reason, addonId: ADDON, nodeId: CHILD },
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30))

interface World {
  readonly h: Harness
  readonly bus: DeliveringBus
  readonly cluster: FakeCluster
  readonly id: number
}

/** A hub with one camera whose stored features are `features`, and no native cap known yet. */
async function world(features: readonly DeviceFeature[]): Promise<World> {
  const bus = new DeliveringBus()
  const cluster = new FakeCluster()
  const h = await setup({
    eventBus: bus,
    capabilityRegistry: new CapabilityRegistry(logger()),
    clusterNativeCaps: cluster.kernel,
  })
  const dev = new FakeDevice('cam-1510')
  h.registry.register(ADDON, asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'cam-1510' })
  await h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'cam-1510',
    id: dev.id,
    type: 'camera',
    name: 'cam-1510',
    parentDeviceId: null,
    features: [...features],
    config: {},
  })
  return { h, bus, cluster, id: dev.id }
}

const featuresOf = async (w: World): Promise<unknown> =>
  (await readDeviceRow(w.h.settingsStore, w.id))['features']
const provisioned = (w: World): number =>
  w.bus.emitted.filter((e) => e.category === EventCategory.DeviceProvisioned).length

describe('stored features follow an applied node manifest (planning#1510)', () => {
  it('updateCaps adds a cap and its event is dropped: the feature is stored when the manifest is applied', async () => {
    const w = await world([])
    w.cluster.applyManifest(w.id, ['camera-info'], 1)
    await settle()
    expect(await featuresOf(w)).toEqual([])

    w.cluster.applyManifest(w.id, ['camera-info', 'ptz'], 1)
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    })
  })

  it('updateCaps removes a cap: the event settles while the registry still lists it, the manifest that drops it settles again', async () => {
    const w = await world([])
    for (const cap of ['camera-info', 'ptz'])
      w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
    w.cluster.applyManifest(w.id, ['camera-info', 'ptz'], 1)
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    })

    // The worker unregisters `ptz`: the event leaves at once, the debounced manifest later.
    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-unregistered'))
    await settle()
    w.cluster.applyManifest(w.id, ['camera-info'], 1)
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([])
    })
  })

  it('updateCaps removes a cap and its event is dropped: the same process retracting it is the confirmation', async () => {
    const w = await world([])
    for (const cap of ['camera-info', 'ptz'])
      w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
    w.cluster.applyManifest(w.id, ['camera-info', 'ptz'], 1)
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    })

    w.cluster.applyManifest(w.id, ['camera-info'], 1)
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([])
    })
    const bound = await w.h.provider.getBindings({ deviceId: w.id })
    expect(bound.entries.map((e) => e.capName)).not.toContain('ptz')
  })

  it('a child that exits and returns keeps the features through the exit and through its partial manifests', async () => {
    const w = await world([])
    for (const cap of ['camera-info', 'ptz'])
      w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
    w.cluster.applyManifest(w.id, ['camera-info', 'ptz'], 1)
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    })
    const before = provisioned(w)

    w.cluster.childGone()
    await settle()
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])

    // The successor restores its devices: one cap first, then the complete set.
    w.bus.emit(bindingEvent(w.id, 'camera-info', 'native-registered'))
    w.cluster.applyManifest(w.id, ['camera-info'], 2)
    await settle()
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-registered'))
    w.cluster.applyManifest(w.id, ['camera-info', 'ptz'], 2)
    await settle()
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    expect(provisioned(w)).toBe(before)
  })

  it('a successor that registers before its predecessor is torn down retracts nothing: a restart is not a removal', async () => {
    const w = await world([])
    for (const cap of ['camera-info', 'ptz'])
      w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
    w.cluster.applyManifest(w.id, ['camera-info', 'ptz'], 1)
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    })
    const before = provisioned(w)

    // Incarnation 2 over incarnation 1's manifest, with only part of its caps restored.
    w.cluster.applyManifest(w.id, ['camera-info'], 2)
    await settle()
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    expect(provisioned(w)).toBe(before)
  })
})
