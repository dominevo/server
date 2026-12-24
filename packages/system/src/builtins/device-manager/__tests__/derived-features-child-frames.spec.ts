/**
 * planning#1510, D1238: a device's stored features are ADDED from its bindings
 * and REMOVED only on evidence. A provider that stops serving a cap makes a
 * candidate; a second look, 30 s later, confirms it only while that provider
 * is still on the connection it spoke on.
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
  ChildDeviceCaps,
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
  COMPOSER_ADDON_ID,
  DeviceFeature,
  EventCategory,
  ptzAutotrackCapability,
  timedRunCapability,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalChildRegistry } from '../../../kernel/transport/local-child-registry.js'
import type {
  LocalChannel,
  LocalTransportServer,
  RequestHandler,
} from '../../../kernel/transport/local-transport.js'
import { RETRACTION_CONFIRM_AFTER_MS } from '../feature-deriver.js'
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
/** The addon behind a composer block: it serves the natives of a device the composer owns. */
const ENGINE = 'camera-grid'

/** What the hub's backend names a child connection: no other connection of that child has it. */
const connectionOf = (childId: string, incarnation: number): string =>
  `hub/${childId}#${incarnation}`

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
    childConnectionOf: (nodeId: string): string | null => {
      const child = this.registry.listChildren().find((c) => `hub/${c.childId}` === nodeId)
      return child === undefined ? null : connectionOf(child.childId, child.incarnation)
    },
    childDeviceCaps: (deviceId: number): readonly ChildDeviceCaps[] =>
      this.registry.listChildren().flatMap((child) => {
        const caps = child.caps.flatMap((cap) =>
          cap.deviceId === deviceId
            ? [{ deviceId, capName: cap.capName, addonId: cap.addonId ?? child.childId }]
            : [],
        )
        if (caps.length === 0) return []
        const connection = connectionOf(child.childId, child.incarnation)
        return [{ nodeId: `hub/${child.childId}`, connection, caps }]
      }),
  }

  async start(): Promise<void> {
    this.registry.onChildRegistered((child) => {
      const delta = child.nativeCapsDelta
      if (delta === undefined || delta.added.length + delta.removed.length === 0) return
      for (const listener of this.listeners) {
        listener({
          nodeId: `hub/${child.childId}`,
          connection: connectionOf(child.childId, child.incarnation),
          ...delta,
        })
      }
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
  async frame(
    channel: ChildChannel,
    deviceId: number,
    capNames: readonly string[],
    addonId: string = ADDON,
  ): Promise<void> {
    await channel.handler({
      kind: 'register',
      childId: addonId,
      caps: [
        { capName: 'device-provider', mode: 'singleton' },
        ...capNames.map((capName) => ({ capName, mode: 'singleton', deviceId, addonId })),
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
  addonId: string = ADDON,
): SystemEvent {
  return {
    id: `${deviceId}-${capName}-${reason}`,
    timestamp: new Date(),
    source: { type: 'device', id: deviceId },
    category: EventCategory.DeviceBindingsChanged,
    data: { deviceId, capName, reason, addonId, nodeId },
  }
}

/** Let the queued settles run; 30 ms of the fake clock, nowhere near a second look. */
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(30)
}
const wait = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms)
}
const MINUTES = 60_000

interface World {
  readonly h: Harness
  readonly bus: DeliveringBus
  readonly hub: HubChildren
  readonly capabilities: CapabilityRegistry
  readonly id: number
}

/** The default-active wrappers of a world, the addon its one device belongs to, a previous boot's state. */
interface WorldOptions {
  readonly wrappers?: readonly CapabilityDefinition[]
  readonly owner?: string
  readonly restartOf?: World
}

const WRAPPER_ADDON = 'wrapper-addon'

/**
 * A hub with one camera whose stored features are `features`, and no native
 * cap known yet. With `restartOf`: the hub restarted over what that world
 * persisted, the device already in its rows.
 */
async function world(
  features: readonly DeviceFeature[],
  { wrappers = [], owner = ADDON, restartOf }: WorldOptions = {},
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
    isNodeRegistered: (nodeId) => nodeId.startsWith('hub/') || nodeId === AGENT,
    ...(restartOf === undefined
      ? {}
      : {
          persisted: {
            settings: restartOf.h.settings,
            settingsStore: restartOf.h.settingsStore,
            addonStoreUnreadable: restartOf.h.addonStoreUnreadable,
          },
        }),
  })
  if (restartOf !== undefined) {
    return { h, bus, hub, capabilities: capabilityRegistry, id: restartOf.id }
  }
  const dev = new FakeDevice('cam-1510')
  h.registry.register(owner, asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: owner, stableId: 'cam-1510' })
  await h.provider.registerDevice({
    addonId: owner,
    stableId: 'cam-1510',
    id: dev.id,
    type: 'camera',
    name: 'cam-1510',
    parentDeviceId: null,
    features: [...features],
    config: {},
  })
  return { h, bus, hub, capabilities: capabilityRegistry, id: dev.id }
}

const featuresOf = async (w: World): Promise<unknown> =>
  (await readDeviceRow(w.h.settingsStore, w.id))['features']
const provisioned = (w: World): number =>
  w.bus.emitted.filter((e) => e.category === EventCategory.DeviceProvisioned).length

const CAPS = ['camera-info', 'ptz', 'reboot']
const FULL = [DeviceFeature.PanTiltZoom, DeviceFeature.Rebootable]
/** {@link FULL} in the order a settle stores it: a hub that booted over a settled row. */
const STORED = [DeviceFeature.Rebootable, DeviceFeature.PanTiltZoom]
const sorted = (features: unknown): unknown =>
  Array.isArray(features) ? [...features].sort() : features
const capsOf = async (w: World): Promise<readonly string[]> =>
  (await w.h.provider.getBindings({ deviceId: w.id })).entries
    .filter((e) => e.nativeAddonId === ADDON)
    .map((e) => e.capName)
    .sort()

/** A child connects and serves `caps` of the device, its events delivered. */
async function serve(
  w: World,
  caps: readonly string[] = CAPS,
  addonId: string = ADDON,
): Promise<ChildChannel> {
  const channel = w.hub.connect()
  for (const cap of caps) {
    w.bus.emit(bindingEvent(w.id, cap, 'native-registered', `hub/${addonId}`, addonId))
  }
  await w.hub.frame(channel, w.id, caps, addonId)
  await settle()
  return channel
}

/** The operator switches the wrapper of `capName` off: the stored row becomes `null`. */
async function switchOff(w: World, capName: string): Promise<void> {
  await w.h.provider.setWrapperActive({
    deviceId: w.id,
    capName,
    wrapperAddonId: WRAPPER_ADDON,
    active: false,
  })
  await settle()
}

/** A running child whose device has every cap of {@link CAPS}, its features stored. */
async function running(w: World): Promise<ChildChannel> {
  const channel = await serve(w)
  expect(sorted(await featuresOf(w))).toEqual(FULL)
  return channel
}

/**
 * The provider stops the way a real one does: it unregisters the device's caps
 * one by one on its live connection (an event and a frame each), `gapMs`
 * apart, and only then its process goes.
 */
async function stop(
  w: World,
  channel: ChildChannel,
  gapMs: number,
  caps: readonly string[] = CAPS,
  addonId: string = ADDON,
): Promise<void> {
  for (let left = caps.length - 1; left >= 0; left -= 1) {
    const cap = caps[left]
    if (cap === undefined) continue
    w.bus.emit(bindingEvent(w.id, cap, 'native-unregistered', `hub/${addonId}`, addonId))
    await w.hub.frame(channel, w.id, caps.slice(0, left), addonId)
    await wait(gapMs)
  }
  channel.close()
  await settle()
}

/** `during` happens, and is settled, while the device rows cannot be read. */
async function whileUnreadable(w: World, during: () => Promise<void>): Promise<void> {
  const { backend } = w.h.settingsStore
  const busy = async (): Promise<never> => {
    throw new Error('sqlite busy')
  }
  const reads = [
    vi.spyOn(backend, 'get').mockImplementation(busy),
    vi.spyOn(backend, 'query').mockImplementation(busy),
  ]
  await during()
  await settle()
  expect(reads.some((read) => read.mock.calls.length > 0)).toBe(true)
  for (const read of reads) read.mockRestore()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a provider that stops, restarts or crashes costs no feature (planning#1510)', () => {
  it.each([
    0, 5, 200,
  ])('stop, its caps unregistered %d ms apart: every feature is still stored minutes later', async (gapMs) => {
    const w = await world([])
    const channel = await running(w)
    const before = provisioned(w)

    await stop(w, channel, gapMs)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })

  it('stop, then restart inside the wait: the successor restoring cap by cap removes nothing', async () => {
    const w = await world([])
    const first = await running(w)
    const before = provisioned(w)
    await stop(w, first, 5)

    await wait(10_000)
    await serve(w, ['camera-info'])
    await wait(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })

  it('stop, then restart after the wait, camera-info first and the rest minutes later', async () => {
    const w = await world([])
    const first = await running(w)
    const before = provisioned(w)
    await stop(w, first, 5)

    await wait(RETRACTION_CONFIRM_AFTER_MS + 15_000)
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    const second = await serve(w, ['camera-info'])
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    for (const cap of ['ptz', 'reboot']) w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
    await w.hub.frame(second, w.id, CAPS)
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })

  it('crash: the connection goes with no word, and the successor restores one cap first', async () => {
    const w = await world([])
    const first = await running(w)
    const before = provisioned(w)

    first.close()
    await wait(MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    await serve(w, ['camera-info'])
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })

  it('hub boot: the owner restores one cap before the rest and the stored features stay', async () => {
    const w = await world(STORED)
    const before = provisioned(w)
    const channel = await serve(w, ['camera-info'])
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    for (const cap of ['ptz', 'reboot']) w.bus.emit(bindingEvent(w.id, cap, 'native-registered'))
    await w.hub.frame(channel, w.id, CAPS)
    await settle()
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })

  it('hub boot: the frame arrives before any event and the stored features stay', async () => {
    const w = await world(STORED)
    const channel = w.hub.connect()
    await w.hub.frame(channel, w.id, ['camera-info'])
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
  })

  it('two connections of one child: what the first retracted is not the word of the one that replaced it', async () => {
    const w = await world([])
    const first = await running(w)
    const before = provisioned(w)

    // The first connection drops two caps while it is still the live one…
    await w.hub.frame(first, w.id, ['camera-info'])
    await settle()
    // …then a successor registers before the predecessor has closed, and the
    // predecessor goes on talking: a late frame, its teardown events, its close.
    const second = w.hub.connect()
    await w.hub.frame(second, w.id, ['camera-info'])
    await w.hub.frame(first, w.id, [])
    for (const cap of CAPS) w.bus.emit(bindingEvent(w.id, cap, 'native-unregistered'))
    await wait(1_000)
    first.close()

    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })

  it('an agent-hosted provider: neither its reconnect nor its unregister event removes a feature', async () => {
    const w = await world([])
    for (const cap of CAPS) w.bus.emit(bindingEvent(w.id, cap, 'native-registered', AGENT))
    await settle()
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-unregistered', AGENT))
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
  })

  it('a device the composer owns keeps its features while the engine addon behind it stops and restarts', async () => {
    const w = await world([], { owner: COMPOSER_ADDON_ID })
    const first = await serve(w, CAPS, ENGINE)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    const before = provisioned(w)

    await stop(w, first, 200, CAPS, ENGINE)
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    await serve(w, ['camera-info'], ENGINE)
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })
})

describe('a cap is added on presence, with or without its event (planning#1510)', () => {
  it('lost register event: the frame that adds the cap stores the feature', async () => {
    const w = await world([])
    const channel = await serve(w, ['camera-info'])
    expect(await featuresOf(w)).toEqual([])

    await w.hub.frame(channel, w.id, ['camera-info', 'ptz'])
    await settle()
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
    expect(await capsOf(w)).toEqual(['camera-info', 'ptz'])
  })
})

describe('a retraction on a live connection removes after the second look (planning#1510)', () => {
  it('a hub child that stops listing one cap: kept through the wait, removed at the look, the binding gone at once', async () => {
    const w = await world([])
    const channel = await running(w)

    await w.hub.frame(channel, w.id, ['camera-info', 'reboot'])
    await settle()
    expect(await capsOf(w)).toEqual(['camera-info', 'reboot'])
    await wait(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    await wait(2_000)
    expect(await featuresOf(w)).toEqual([DeviceFeature.Rebootable])
  })

  it('the event alone decides nothing for a hub child; the frame that follows starts the wait', async () => {
    const w = await world([])
    const channel = await running(w)

    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-unregistered'))
    await wait(RETRACTION_CONFIRM_AFTER_MS * 2)
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    await w.hub.frame(channel, w.id, ['camera-info', 'reboot'])
    await wait(RETRACTION_CONFIRM_AFTER_MS + 1_000)
    expect(await featuresOf(w)).toEqual([DeviceFeature.Rebootable])
  })

  it('a cap served again inside the wait ends its candidate: nothing is removed, then or later', async () => {
    const w = await world([])
    const channel = await running(w)
    const before = provisioned(w)

    await w.hub.frame(channel, w.id, ['camera-info', 'reboot'])
    await wait(10_000)
    await w.hub.frame(channel, w.id, CAPS)
    await wait(5 * MINUTES)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    expect(provisioned(w)).toBe(before)
  })

  it('withdrawn, back, withdrawn on one connection: the wait counts from the last withdrawal', async () => {
    const w = await world([])
    const channel = await running(w)
    const without = ['camera-info', 'reboot']

    await w.hub.frame(channel, w.id, without)
    await wait(20_000)
    // The settle that would have seen the cap bound again cannot read: only the frame says it.
    await whileUnreadable(w, () => w.hub.frame(channel, w.id, CAPS))
    await w.hub.frame(channel, w.id, without)
    await wait(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    await wait(2_000)
    expect(await featuresOf(w)).toEqual([DeviceFeature.Rebootable])
  })

  it("the same in the hub's own process, where only the registered event says it", async () => {
    const w = await world([])
    const say = (cap: string, reason: 'native-registered' | 'native-unregistered'): void => {
      if (reason === 'native-registered') {
        w.capabilities.registerNativeProvider(cap, w.id, ADDON, {})
      } else w.capabilities.unregisterNativeProvider(cap, w.id)
      w.bus.emit(bindingEvent(w.id, cap, reason, 'hub'))
    }
    for (const cap of CAPS) say(cap, 'native-registered')
    await settle()
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    say('ptz', 'native-unregistered')
    await wait(20_000)
    await whileUnreadable(w, async () => say('ptz', 'native-registered'))
    say('ptz', 'native-unregistered')
    await wait(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    await wait(2_000)
    expect(await featuresOf(w)).toEqual([DeviceFeature.Rebootable])
  })

  it("the hub's own process unregistering one cap removes it after the wait", async () => {
    const w = await world([])
    for (const cap of CAPS) {
      w.capabilities.registerNativeProvider(cap, w.id, ADDON, {})
      w.bus.emit(bindingEvent(w.id, cap, 'native-registered', 'hub'))
    }
    await settle()
    expect(sorted(await featuresOf(w))).toEqual(FULL)

    w.capabilities.unregisterNativeProvider('ptz', w.id)
    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-unregistered', 'hub'))
    await wait(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    expect(sorted(await featuresOf(w))).toEqual(FULL)
    await wait(2_000)
    expect(await featuresOf(w)).toEqual([DeviceFeature.Rebootable])
  })

  it('a device removed while a look is pending leaves no look behind', async () => {
    const w = await world([])
    const channel = await running(w)
    const idle = vi.getTimerCount()

    await w.hub.frame(channel, w.id, ['camera-info', 'reboot'])
    await settle()
    expect(vi.getTimerCount()).toBe(idle + 1)

    await w.h.provider.removeDevice({ deviceId: w.id })
    await settle()
    expect(vi.getTimerCount()).toBe(idle)
  })
})

describe('a wrapper cap follows its companion and the operator (planning#1510)', () => {
  it('timed-run leaves with switch once the switch retraction is confirmed, not before', async () => {
    const w = await world([], { wrappers: [timedRunCapability] })
    const channel = await serve(w, ['camera-info', 'switch'])
    expect(await featuresOf(w)).toContain(DeviceFeature.TimedRun)

    // The driver drops the switch; nothing says anything about `timed-run`.
    w.bus.emit(bindingEvent(w.id, 'switch', 'native-unregistered'))
    await w.hub.frame(channel, w.id, ['camera-info'])
    await wait(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    expect(await featuresOf(w)).toContain(DeviceFeature.TimedRun)

    await wait(2_000)
    expect(await featuresOf(w)).not.toContain(DeviceFeature.TimedRun)
  })

  it('a companion that is merely not bound yet takes nothing with it', async () => {
    const w = await world([], { wrappers: [timedRunCapability] })
    const first = await serve(w, ['camera-info', 'switch'])
    expect(await featuresOf(w)).toContain(DeviceFeature.TimedRun)

    // The child restarts and restores `camera-info` before `switch`.
    await stop(w, first, 5, ['camera-info', 'switch'])
    await serve(w, ['camera-info'])
    await wait(5 * MINUTES)
    expect(await featuresOf(w)).toContain(DeviceFeature.TimedRun)
  })

  it('a wrapper the operator switches off while its provider is online loses its feature at once', async () => {
    const w = await world([], { wrappers: [ptzAutotrackCapability] })
    await serve(w, ['camera-info', 'ptz'])
    expect(await featuresOf(w)).toEqual(
      expect.arrayContaining([DeviceFeature.PanTiltZoom, DeviceFeature.PtzAutotrack]),
    )

    await switchOff(w, 'ptz-autotrack')
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
  })

  it('a switch-off made while the provider was down survives a hub restart', async () => {
    const wrappers = [ptzAutotrackCapability]
    const w = await world([], { wrappers })
    const channel = await serve(w, ['camera-info', 'ptz'])
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)

    // The provider stops; with nobody serving the device, the switch-off removes nothing yet.
    await stop(w, channel, 5, ['camera-info', 'ptz'])
    await switchOff(w, 'ptz-autotrack')
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)

    // The hub restarts: nothing it remembered is left, only what it persisted.
    const next = await world([], { wrappers, restartOf: w })
    await serve(next, ['camera-info', 'ptz'])
    await wait(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    expect(await featuresOf(next)).toContain(DeviceFeature.PtzAutotrack)
    await wait(2_000)
    expect(await featuresOf(next)).toEqual([DeviceFeature.PanTiltZoom])
  })

  it('a switch-off made while the provider was down waits for its return, then for the second look', async () => {
    const w = await world([], { wrappers: [ptzAutotrackCapability] })
    const channel = await serve(w, ['camera-info', 'ptz'])
    await stop(w, channel, 5, ['camera-info', 'ptz'])
    await switchOff(w, 'ptz-autotrack')
    await wait(5 * MINUTES)
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)

    await serve(w, ['camera-info', 'ptz'])
    await wait(RETRACTION_CONFIRM_AFTER_MS - 1_000)
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)
    await wait(2_000)
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
  })

  it("the hub's own process serving the device: the switch-off removes at once", async () => {
    const w = await world([], { wrappers: [ptzAutotrackCapability] })
    w.capabilities.registerNativeProvider('ptz', w.id, ADDON, {})
    w.bus.emit(bindingEvent(w.id, 'ptz', 'native-registered', 'hub'))
    await settle()
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)

    await switchOff(w, 'ptz-autotrack')
    expect(await featuresOf(w)).toEqual([DeviceFeature.PanTiltZoom])
  })

  it.each([
    ['an agent-hosted provider', ADDON, AGENT],
    ['a device the composer owns', COMPOSER_ADDON_ID, null],
  ])('%s: the hub cannot tell a native is absent, so the switch-off keeps the feature', async (_who, owner, agent) => {
    const w = await world([], { wrappers: [ptzAutotrackCapability], owner })
    // The composer lists a cap of its own; the engine behind the block may still have one to add.
    if (agent === null) {
      await serve(w, ['camera-info'], COMPOSER_ADDON_ID)
      await serve(w, ['ptz'], ENGINE)
    } else w.bus.emit(bindingEvent(w.id, 'ptz', 'native-registered', agent))
    await settle()
    await switchOff(w, 'ptz-autotrack')
    await wait(5 * MINUTES)
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)
  })
})

describe('a stored `null` means "no wrapper", never "function off" (planning#1510)', () => {
  const ALL = ['camera-info', 'ptz', 'ptz-autotrack']

  /** A camera with its own autotrack, whose emulated one the operator switched off. */
  async function nativeAutotrack(): Promise<{ w: World; channel: ChildChannel }> {
    const w = await world([])
    const channel = await serve(w, ALL)
    await switchOff(w, 'ptz-autotrack')
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)
    return { w, channel }
  }

  it('hub restart: the native that registers after the other caps keeps its feature all along', async () => {
    const { w } = await nativeAutotrack()
    const next = await world([], { restartOf: w })
    const before = provisioned(next)
    const channel = await serve(next, ['camera-info'])
    expect(await featuresOf(next)).toContain(DeviceFeature.PtzAutotrack)
    await wait(20_000)

    for (const cap of ALL.slice(1)) next.bus.emit(bindingEvent(next.id, cap, 'native-registered'))
    await next.hub.frame(channel, next.id, ALL)
    await wait(5 * MINUTES)
    expect(await featuresOf(next)).toContain(DeviceFeature.PtzAutotrack)
    expect(provisioned(next)).toBe(before)
  })

  it.each([
    0, 5, 200,
  ])('provider stop, its caps unregistered %d ms apart: the native feature is still stored minutes later', async (gapMs) => {
    const { w, channel } = await nativeAutotrack()
    const before = provisioned(w)
    await stop(w, channel, gapMs, ALL)
    await wait(5 * MINUTES)
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)
    expect(provisioned(w)).toBe(before)
  })

  it('a switch-off while the provider is shedding its caps is not immediate either', async () => {
    const { w, channel } = await nativeAutotrack()
    w.bus.emit(bindingEvent(w.id, 'ptz-autotrack', 'native-unregistered'))
    await w.hub.frame(channel, w.id, ['camera-info', 'ptz'])
    await switchOff(w, 'ptz-autotrack')
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)
    channel.close()
    await wait(5 * MINUTES)
    expect(await featuresOf(w)).toContain(DeviceFeature.PtzAutotrack)
  })

  it('a `null` on a cap that has no wrapper (doorbell) says nothing, at a restart or at a stop', async () => {
    const caps = ['camera-info', 'doorbell']
    const w = await world([])
    await serve(w, caps)
    await switchOff(w, 'doorbell')
    expect(await featuresOf(w)).toEqual([DeviceFeature.DoorbellButton])

    const next = await world([], { restartOf: w })
    const channel = await serve(next, ['camera-info'])
    await wait(5 * MINUTES)
    expect(await featuresOf(next)).toEqual([DeviceFeature.DoorbellButton])

    next.bus.emit(bindingEvent(next.id, 'doorbell', 'native-registered'))
    await next.hub.frame(channel, next.id, caps)
    await settle()
    expect(await capsOf(next)).toEqual(caps)
    await stop(next, channel, 200, caps)
    await wait(5 * MINUTES)
    expect(await featuresOf(next)).toEqual([DeviceFeature.DoorbellButton])
  })
})
