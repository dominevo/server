/**
 * planning#1510, D1238: a device's stored features are ADDED from its bindings
 * and REMOVED only on a retraction, never because a cap is not bound.
 *
 * The hub side of a child runner here is the REAL `LocalChildRegistry`: each
 * `frame()` is a `register` frame through its handler, and the change it hands
 * on is the one the registry computed. The hub's backend forwards that change
 * to the kernel hook unchanged (`child-native-caps-announce.spec.ts` proves that
 * half through the real service); the three lines doing it here stand in for it.
 */
import { CapabilityRegistry } from '@dominevo/server/system'
import type {
  CapabilityDefinition,
  ChildNativeCapsListener,
  EventFilter,
  IEventBus,
  IScopedLogger,
  KnownEventCategory,
  SystemEvent,
  TypedEventFilter,
  TypedSystemEvent,
} from '@dominevo/types'
import {
  DeviceFeature,
  EventCategory,
  ptzAutotrackCapability,
  timedRunCapability,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { LocalChildRegistry } from '../../../kernel/transport/local-child-registry.js'
import type {
  LocalChannel,
  LocalTransportServer,
  RequestHandler,
} from '../../../kernel/transport/local-transport.js'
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
const AGENT = 'agent-1'

/** One connection of the child runner to the hub. */
class ChildChannel implements LocalChannel {
  handler: RequestHandler = async () => undefined
  private closeHandler: () => void = () => {}
  async request(): Promise<unknown> {
    return undefined
  }
  emit(): void {}
  onRequest(h: RequestHandler): void {
    this.handler = h
  }
  onEvent(): void {}
  onClose(h: () => void): void {
    this.closeHandler = h
  }
  close(): void {
    this.closeHandler()
  }
}

class ChildServer implements LocalTransportServer {
  private handler: ((c: LocalChannel) => void) | null = null
  async listen(): Promise<void> {}
  onConnection(h: (c: LocalChannel) => void): void {
    this.handler = h
  }
  async close(): Promise<void> {}
  accept(channel: LocalChannel): void {
    this.handler?.(channel)
  }
}

/** The hub's side of a child runner: the real registry, fed register frames. */
class HubChildren {
  private readonly server = new ChildServer()
  private readonly registry = new LocalChildRegistry({ server: this.server })
  private readonly listeners = new Set<ChildNativeCapsListener>()

  readonly kernel = {
    onChildNativeCapsChanged: (listener: ChildNativeCapsListener) => {
      this.listeners.add(listener)
      return () => {
        this.listeners.delete(listener)
      }
    },
  }

  async start(): Promise<void> {
    this.registry.onChildRegistered((child) => {
      const delta = child.nativeCapsDelta
      if (delta === undefined || delta.added.length + delta.removed.length === 0) return
      for (const listener of this.listeners) listener({ nodeId: `hub/${child.childId}`, ...delta })
    })
    await this.registry.start()
  }

  /** The child process connects: a new incarnation. */
  connect(): ChildChannel {
    const channel = new ChildChannel()
    this.server.accept(channel)
    return channel
  }

  /** The child sends its complete cap set (first `register`, or an `updateCaps`). */
  async frame(channel: ChildChannel, deviceId: number, capNames: readonly string[]): Promise<void> {
    await channel.handler({
      kind: 'register',
      childId: ADDON,
      caps: [
        { capName: 'device-provider', mode: 'singleton' },
        ...capNames.map((capName) => ({ capName, mode: 'singleton', deviceId, addonId: ADDON })),
      ],
      rawForward: true,
    })
  }
}

function bindingEvent(
  deviceId: number,
  capName: string,
  reason: 'native-registered' | 'native-unregistered',
  nodeId: string = CHILD,
): SystemEvent {
  return {
    id: `${deviceId}-${capName}-${reason}`,
    timestamp: new Date(),
    source: { type: 'device', id: deviceId },
    category: EventCategory.DeviceBindingsChanged,
    data: { deviceId, capName, reason, addonId: ADDON, nodeId },
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30))

interface World {
  readonly h: Harness
  readonly bus: DeliveringBus
  readonly hub: HubChildren
  readonly id: number
}

/** The default-active wrappers of a world, and the type its one device is persisted with. */
interface WorldOptions {
  readonly wrappers?: readonly CapabilityDefinition[]
  readonly deviceType?: string
}

const WRAPPER_ADDON = 'wrapper-addon'

/** A hub with one camera whose stored features are `features`, and no native cap known yet. */
async function world(
  features: readonly DeviceFeature[],
  { wrappers = [], deviceType = 'camera' }: WorldOptions = {},
): Promise<World> {
  const bus = new DeliveringBus()
  const hub = new HubChildren()
  await hub.start()
  const capabilityRegistry = new CapabilityRegistry(logger())
  for (const definition of wrappers) {
    capabilityRegistry.declareCapability(definition)
    capabilityRegistry.registerWrapper(definition.name, WRAPPER_ADDON, { defaultActive: true })
  }
  const h = await setup({
    eventBus: bus,
    capabilityRegistry,
    childNativeCaps: hub.kernel,
    isNodeRegistered: (nodeId) => nodeId === CHILD || nodeId === AGENT,
  })
  const dev = new FakeDevice('cam-1510')
  dev.type = deviceType
  h.registry.register(ADDON, asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'cam-1510' })
  await h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'cam-1510',
    id: dev.id,
    type: deviceType,
    name: 'cam-1510',
    parentDeviceId: null,
    features: [...features],
    config: {},
  })
  return { h, bus, hub, id: dev.id }
}

const featuresOf = async (w: World): Promise<unknown> =>
  (await readDeviceRow(w.h.settingsStore, w.id))['features']
const provisioned = (w: World): number =>
  w.bus.emitted.filter((e) => e.category === EventCategory.DeviceProvisioned).length

const PTZ = [DeviceFeature.PanTiltZoom]
const capsOf = async (w: World): Promise<readonly string[]> =>
  (await w.h.provider.getBindings({ deviceId: w.id })).entries
    .filter((e) => e.nativeAddonId === ADDON)
    .map((e) => e.capName)
    .sort()

/** A running child whose device has `camera-info` and `ptz`, events delivered, feature stored. */
async function running(w: World): Promise<ChildChannel> {
  const channel = w.hub.connect()
  for (const cap of ['camera-info', 'ptz']) w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
  await w.hub.frame(channel, w.id, ['camera-info', 'ptz'])
  await vi.waitFor(async () => {
    expect(await featuresOf(w)).toEqual(PTZ)
  })
  return channel
}

describe('a cap that is not bound removes nothing (planning#1510)', () => {
  it('hub boot: the owner restores one cap before the rest and the stored feature stays', async () => {
    const w = await world(PTZ)
    const before = provisioned(w)
    const channel = w.hub.connect()
    w.bus.emit(bindingEvent(w.id, 'camera-info', 'native-registered'))
    await w.hub.frame(channel, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)

    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-registered'))
    await w.hub.frame(channel, w.id, ['camera-info', 'ptz'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
    expect(provisioned(w)).toBe(before)
  })

  it('hub boot: the frame arrives before any event and the stored feature stays', async () => {
    const w = await world(PTZ)
    const channel = w.hub.connect()
    await w.hub.frame(channel, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
  })

  it('child restart: the features survive the exit and the successor restoring cap by cap', async () => {
    const w = await world([])
    const first = await running(w)
    const before = provisioned(w)

    first.close()
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)

    const second = w.hub.connect()
    w.bus.emit(bindingEvent(w.id, 'camera-info', 'native-registered'))
    await w.hub.frame(second, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-registered'))
    await w.hub.frame(second, w.id, ['camera-info', 'ptz'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
    expect(provisioned(w)).toBe(before)
  })

  it('crossed connections: a successor registering before its predecessor closed retracts nothing', async () => {
    const w = await world([])
    await running(w)
    const before = provisioned(w)

    const second = w.hub.connect()
    await w.hub.frame(second, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
    expect(await capsOf(w)).toEqual(['camera-info', 'ptz'])
    expect(provisioned(w)).toBe(before)
  })

  it('a provider that tears its devices down while it stops leaves no retraction behind for its restart', async () => {
    const w = await world([])
    const first = await running(w)

    // Every cap of the device is unregistered in one pass, then the process goes.
    for (const cap of ['ptz', 'camera-info']) {
      w.bus.emit(bindingEvent(w.id, cap, 'native-unregistered'))
    }
    first.close()
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)

    const second = w.hub.connect()
    w.bus.emit(bindingEvent(w.id, 'camera-info', 'native-registered'))
    await w.hub.frame(second, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
  })

  it('agent reconnect: an agent device whose caps come back one by one keeps its features', async () => {
    const w = await world(PTZ)
    w.bus.emit(bindingEvent(w.id, 'camera-info', 'native-registered', AGENT))
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
  })
})

describe('a retraction removes, an addition adds, with or without the event (planning#1510)', () => {
  it('lost register event: the frame that adds the cap stores the feature', async () => {
    const w = await world([])
    const channel = w.hub.connect()
    w.bus.emit(bindingEvent(w.id, 'camera-info', 'native-registered'))
    await w.hub.frame(channel, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual([])

    await w.hub.frame(channel, w.id, ['camera-info', 'ptz'])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual(PTZ)
    })
    expect(await capsOf(w)).toEqual(['camera-info', 'ptz'])
  })

  it('lost unregister event: the same connection no longer listing the cap removes the feature and the binding', async () => {
    const w = await world([])
    const channel = await running(w)

    await w.hub.frame(channel, w.id, ['camera-info'])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([])
    })
    expect(await capsOf(w)).toEqual(['camera-info'])
  })

  it('the unregister event removes the feature, and the frame that follows changes nothing more', async () => {
    const w = await world([])
    const channel = await running(w)

    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-unregistered'))
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([])
    })
    const before = provisioned(w)
    await w.hub.frame(channel, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual([])
    expect(provisioned(w)).toBe(before)
  })

  it('an agent device loses a feature on its unregister event, as before', async () => {
    const w = await world([])
    for (const cap of ['camera-info', 'ptz']) {
      w.bus.emit(bindingEvent(w.id, cap, 'native-registered', AGENT))
    }
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual(PTZ)
    })
    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-unregistered', AGENT))
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([])
    })
  })
})

describe('the limit of removal on evidence (planning#1510)', () => {
  it('a cap the restarted provider never registers again keeps its feature: nothing retracted it', async () => {
    const w = await world([])
    const first = await running(w)
    first.close()

    const second = w.hub.connect()
    w.bus.emit(bindingEvent(w.id, 'camera-info', 'native-registered'))
    await w.hub.frame(second, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toEqual(PTZ)
  })
})

describe('a wrapper cap the hub itself stopped binding is retracted with no event (planning#1510)', () => {
  /** A running child whose device has `camera-info` and `caps`, events delivered. */
  async function serving(w: World, caps: readonly string[]): Promise<ChildChannel> {
    const channel = w.hub.connect()
    for (const cap of ['camera-info', ...caps]) {
      w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
    }
    await w.hub.frame(channel, w.id, ['camera-info', ...caps])
    return channel
  }

  it('a wrapper bound through a companion cap goes when the companion is retracted', async () => {
    const w = await world([], { wrappers: [timedRunCapability] })
    const channel = await serving(w, ['switch'])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toContain(DeviceFeature.TimedRun)
    })

    // The driver drops the switch; no event says anything about `timed-run`.
    w.bus.emit(bindingEvent(w.id, 'switch', 'native-unregistered'))
    await w.hub.frame(channel, w.id, ['camera-info'])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).not.toContain(DeviceFeature.TimedRun)
    })
  })

  it('a companion that is merely not bound yet takes nothing with it', async () => {
    const w = await world([], { wrappers: [timedRunCapability] })
    const first = await serving(w, ['switch'])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toContain(DeviceFeature.TimedRun)
    })

    // The child restarts and restores `camera-info` before `switch`.
    first.close()
    const second = w.hub.connect()
    await w.hub.frame(second, w.id, ['camera-info'])
    await settle()
    expect(await featuresOf(w)).toContain(DeviceFeature.TimedRun)
  })

  it('a wrapper the device type excludes is removed at the next settle', async () => {
    const w = await world([DeviceFeature.PtzAutotrack], {
      wrappers: [ptzAutotrackCapability],
      deviceType: 'sensor',
    })
    await serving(w, [])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual([])
    })
  })

  it('a wrapper the operator switched off while the provider restarts is removed once it is back', async () => {
    const w = await world([], { wrappers: [ptzAutotrackCapability] })
    await serving(w, ['ptz'])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).toEqual(
        expect.arrayContaining([DeviceFeature.PanTiltZoom, DeviceFeature.PtzAutotrack]),
      )
    })

    // The provider stops: its teardown unregisters every cap, and nothing is removed.
    for (const cap of ['camera-info', 'ptz']) {
      w.bus.emit(bindingEvent(w.id, cap, 'native-unregistered'))
    }
    await settle()
    await w.h.provider.setWrapperActive({
      deviceId: w.id,
      capName: 'ptz-autotrack',
      wrapperAddonId: WRAPPER_ADDON,
      active: false,
    })
    await settle()
    expect(await featuresOf(w)).toEqual(
      expect.arrayContaining([DeviceFeature.PanTiltZoom, DeviceFeature.PtzAutotrack]),
    )

    await serving(w, ['ptz'])
    await vi.waitFor(async () => {
      expect(await featuresOf(w)).not.toContain(DeviceFeature.PtzAutotrack)
    })
    expect(await featuresOf(w)).toContain(DeviceFeature.PanTiltZoom)
  })
})
