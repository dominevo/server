/**
 * An instance that was replaced or removed never speaks for its device again: what it still had pending
 * (a timer, a subscription, a queued or running reconcile, a spawn, a probe retry) ends with it
 * (planning#1462).
 */
import {
  type AccessoryChildSpec,
  type AddonApi,
  type DeviceConstructor,
  type DeviceContext,
  DeviceType,
  type IDevice,
  type IEventBus,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '../../capability-registry.js'
import { DeviceRegistry } from '../../device-registry.js'
import { createBrokerDeviceManagerApi } from '../../moleculer/device-cap-proxy.js'

const bus: IEventBus = { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] }
/** Longer than the late reconcile (500 ms) and the first probe retries. */
const LONG_AFTER = 120_000

interface Call {
  readonly method: string
  readonly input: Readonly<Record<string, unknown>>
}

function world() {
  const calls: Call[] = []
  const lines: string[] = []
  const say = (message: string): void => {
    lines.push(message)
  }
  const logger: IScopedLogger = {
    info: say,
    warn: say,
    error: say,
    debug: say,
    child: () => logger,
    withTags: () => logger,
  }
  const ids = new Map<string, number>()
  const rows = new Map<number, Record<string, unknown>>()
  const children: { id: number; stableId: string; name: string; linkDeviceId: number }[] = []
  const childrenOf = (parent: number): readonly object[] =>
    children.filter((child) => child.linkDeviceId === parent)
  /** Runs inside the call it answers for: a spec holds or fails it here. */
  const hooks: { onCall: (call: Call) => Promise<void> | void } = { onCall: () => {} }
  const answer = (method: string, input: Call['input']): unknown => {
    const id = Number(input['deviceId'])
    if (method === 'allocateDeviceId') {
      const stableId = String(input['stableId'])
      ids.set(stableId, ids.get(stableId) ?? 500 + ids.size)
      return { id: ids.get(stableId) }
    }
    if (method === 'persistConfig') rows.set(id, { ...Object(input['data']) })
    if (method === 'loadConfig') return rows.get(id) ?? {}
    if (method === 'loadRuntimeState') return {}
    if (method === 'getChildrenBatch') {
      return Object.fromEntries([...ids.values()].map((parent) => [parent, childrenOf(parent)]))
    }
    if (method === 'getChildren') return childrenOf(id)
    return method === 'loadMeta' ? null : undefined
  }
  const deviceManager = new Proxy(
    {},
    {
      get: (_t, method) => {
        if (typeof method !== 'string') return undefined
        const run = async (raw: unknown): Promise<unknown> => {
          const call: Call = { method, input: { ...Object(raw) } }
          calls.push(call)
          await hooks.onCall(call)
          return answer(method, call.input)
        }
        return { mutate: run, query: run }
      },
    },
  )
  // Documented type boundary: a recording double at the generated AddonApi seam.
  const api = { deviceManager } as unknown as AddonApi
  const registry = new DeviceRegistry()
  const devices = createBrokerDeviceManagerApi({
    api,
    addonId: 'provider-generic',
    nodeId: 'hub',
    logger,
    eventBus: bus,
    registry,
    capabilityRegistry: new CapabilityRegistry(logger),
  })
  return {
    devices,
    registry,
    calls,
    lines,
    rows,
    hooks,
    children,
    /** The names the hub was told in a register, in order. */
    registered: () =>
      calls.filter((c) => c.method === 'registerDevice').map((c) => c.input['name']),
  }
}
type World = ReturnType<typeof world>

/** Hold the calls `match` picks until `release`; `reached` resolves with the first one. */
function hold(w: World, match: (call: Call) => boolean) {
  let release = (): void => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  let arrived = (): void => {}
  const reached = new Promise<void>((resolve) => {
    arrived = resolve
  })
  w.hooks.onCall = async (call) => {
    if (!match(call)) return
    arrived()
    await released
  }
  return { release, reached }
}

interface Behaviour {
  readonly children?: readonly AccessoryChildSpec[]
  /** The driver's own teardown. */
  readonly removeDevice?: () => Promise<void>
  /** What the instance does when it is probed; by default it stamps the probe. */
  readonly onProbe?: (instance: Instance) => Promise<void>
}

interface Instance {
  readonly device: IDevice
  readonly probes: () => number
  readonly activated: () => boolean
  readonly childrenRead: () => number
  /** Write a newer probe into the slice, as a probe that lands does. */
  stamp(): void
  reprobe(): Promise<void>
}

/** A device whose instances the spec can reach after they were replaced. */
function deviceClass(built: Instance[], behave: (generation: number) => Behaviour) {
  function Device(ctx: DeviceContext): IDevice {
    const behaviour = behave(built.length)
    const listeners = new Set<(slice: unknown) => void>()
    let lastProbedAt = 0
    let probes = 0
    let activated = false
    let childrenRead = 0
    const device = {
      id: ctx.id,
      stableId: ctx.stableId,
      parentDeviceId: ctx.parentDeviceId ?? null,
      type: DeviceType.Container,
      name: `build ${built.length + 1}`,
      online: true,
      features: [],
      config: { values: {}, get: () => undefined, set: async () => {}, setAll: async () => {} },
      runtimeState: {
        getCapState: (cap: string) => (cap === 'feature-probe' ? { lastProbedAt } : undefined),
        subscribeCap: (_cap: string, cb: (slice: unknown) => void) => {
          listeners.add(cb)
          return () => listeners.delete(cb)
        },
      },
      removeDevice: behaviour.removeDevice ?? (async () => {}),
      getSettingsUISchema: () => ({ sections: [] }),
      applySettingsPatch: async () => {},
      onProbe: async () => {
        probes += 1
        if (behaviour.onProbe === undefined) instance.stamp()
        else await behaviour.onProbe(instance)
      },
      onActivate: async () => {
        activated = true
      },
      getAccessoryChildren: () => {
        childrenRead += 1
        return behaviour.children ?? []
      },
      _kernelReprobe: async (): Promise<void> => {},
    }
    const instance: Instance = {
      // Documented type boundary: a structural device double.
      device: device as unknown as IDevice,
      probes: () => probes,
      activated: () => activated,
      childrenRead: () => childrenRead,
      stamp: () => {
        lastProbedAt += 1
        for (const listener of [...listeners]) listener({ lastProbedAt })
      },
      reprobe: () => device._kernelReprobe(),
    }
    built.push(instance)
    return instance.device
  }
  // Documented type boundary: a factory used with `new`, narrowed to the constructor type.
  return Device as unknown as DeviceConstructor<IDevice>
}

const nth = (built: readonly Instance[], index: number): Instance => {
  const instance = built[index]
  if (instance === undefined) throw new Error(`instance ${index} was not built`)
  return instance
}

const childOf = (built: IDevice[]): AccessoryChildSpec => ({
  stableIdSuffix: 'relay',
  meta: { type: DeviceType.Switch, name: 'Relay' },
  config: {},
  factory: (ctx) => {
    const inner: Instance[] = []
    const Child = deviceClass(inner, () => ({}))
    const child = new Child(ctx)
    built.push(child)
    return child
  },
})

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)
const later = (): Promise<unknown> => vi.advanceTimersByTimeAsync(LONG_AFTER)

beforeEach(() => {
  // Advancing by itself: the kernel coalesces its child reads on a zero timer.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
})

/** A device built, then built again from another config; `built` holds both instances. */
async function replaced(
  w: World,
  before: (first: Instance) => void = () => {},
  behave: (generation: number) => Behaviour = () => ({}),
) {
  const built: Instance[] = []
  const { id } = await w.devices.create('board', deviceClass(built, behave), {})
  before(nth(built, 0))
  await w.devices.applyDerivedSpec(id, { config: { parts: 'one relay' } })
  return { id, built, first: nth(built, 0), second: nth(built, 1) }
}

const REREAD = 'feature-probe slice updated — re-running accessory reconcile'

describe('an instance that was replaced', () => {
  it('loses the reconcile its last probe had armed', async () => {
    const w = world()
    const { id, second } = await replaced(w, (first) => first.stamp())
    w.calls.length = 0
    await later()
    expect(w.registered()).toEqual([])
    expect(w.lines).not.toContain(REREAD)
    expect(w.registry.getById(id)).toBe(second.device)
  })

  it('arms none when a probe lands on it afterwards', async () => {
    const w = world()
    const { first, second } = await replaced(w)
    w.calls.length = 0
    first.stamp()
    await later()
    expect(w.lines).not.toContain(REREAD)
    expect(w.registered()).toEqual([])
    // The live one still does.
    second.stamp()
    await later()
    expect(w.registered()).toEqual(['build 2'])
  })

  it('does not probe again when its driver asks', async () => {
    const w = world()
    const { first } = await replaced(w)
    const probes = first.probes()
    await first.reprobe()
    expect(first.probes()).toBe(probes)
  })

  it('drops the reconcile that was queued, and the rest of the one that ran', async () => {
    const w = world()
    const built: Instance[] = []
    const { id } = await w.devices.create(
      'board',
      deviceClass(built, () => ({})),
      {},
    )
    const first = nth(built, 0)
    const read = first.childrenRead()
    const held = hold(w, (c) => c.method === 'registerDevice' && c.input['name'] === 'build 1')
    w.calls.length = 0
    const running = first.reprobe()
    const queued = first.reprobe()
    await held.reached
    await w.devices.applyDerivedSpec(id, { config: { parts: 'one relay' } })
    held.release()
    await Promise.all([running, queued])
    expect(w.registered().filter((name) => name === 'build 1')).toHaveLength(1)
    expect(first.childrenRead()).toBe(read)
  })

  it('says nothing more while its driver is still taking it down', async () => {
    const w = world()
    const built: Instance[] = []
    let gone = (): void => {}
    const removing = new Promise<void>((resolve) => {
      gone = resolve
    })
    const Device = deviceClass(built, () => ({ removeDevice: () => removing }))
    const { id } = await w.devices.create('board', Device, {})
    const first = nth(built, 0)
    const teardown = w.devices.decommission(id)
    await settle()
    // Still in the registry: the driver has not answered yet.
    expect(w.registry.getById(id)).toBe(first.device)
    w.calls.length = 0
    await first.reprobe()
    expect(w.registered()).toEqual([])
    gone()
    await teardown
  })

  it('says nothing for an id the registry gave to another instance', async () => {
    const w = world()
    const built: Instance[] = []
    const { id } = await w.devices.create(
      'board',
      deviceClass(built, () => ({})),
      {},
    )
    w.registry.remove(id)
    w.calls.length = 0
    nth(built, 0).stamp()
    await later()
    expect(w.registered()).toEqual([])
  })

  it.each([
    'loadMeta',
    'loadConfig',
  ])('does not finish a child whose %s was still being read', async (method) => {
    const w = world()
    const children: IDevice[] = []
    const built: Instance[] = []
    const behave = (generation: number): Behaviour => ({
      children: generation === 0 ? [childOf(children)] : [],
    })
    const childId = await w.devices.allocateDeviceId('board-relay')
    const held = hold(w, (c) => c.method === method && c.input['deviceId'] === childId)
    const creating = w.devices.create('board', deviceClass(built, behave), {})
    await held.reached
    const { id } = nth(built, 0).device
    await w.devices.decommission(id)
    w.calls.length = 0
    held.release()
    await creating
    await later()
    expect(children).toEqual([])
    expect(w.registry.getById(childId)).toBeNull()
    expect(w.calls.map((c) => c.method)).not.toContain('applyInitialMeta')
    expect(w.lines).not.toContain('Accessory child spawn failed')
  })

  it('removes no child of its successor', async () => {
    const w = world()
    const built: Instance[] = []
    const { id } = await w.devices.create(
      'board',
      deviceClass(built, () => ({})),
      {},
    )
    w.children.push({ id: 900, stableId: 'board-gone', name: 'Gone', linkDeviceId: id })
    const first = nth(built, 0)
    // The first complete read that misses the child: a second agreeing one would remove it.
    await first.reprobe()
    const held = hold(w, (c) => c.method === 'getChildrenBatch')
    const running = first.reprobe()
    await held.reached
    await w.devices.decommission(id)
    held.release()
    await running
    expect(w.calls.map((c) => c.method)).not.toContain('removeDevice')
  })

  it('stops removing children when it is taken down between two of them', async () => {
    const w = world()
    const built: Instance[] = []
    const { id } = await w.devices.create(
      'board',
      deviceClass(built, () => ({})),
      {},
    )
    for (const child of [900, 901]) {
      w.children.push({ id: child, stableId: `board-${child}`, name: 'Gone', linkDeviceId: id })
    }
    const first = nth(built, 0)
    await first.reprobe()
    const held = hold(w, (c) => c.method === 'removeDevice')
    const running = first.reprobe()
    await held.reached
    await w.devices.decommission(id)
    held.release()
    await running
    expect(w.calls.filter((c) => c.method === 'removeDevice')).toHaveLength(1)
  })
})

describe('an instance taken down while it probes', () => {
  it('is not activated and tries no other probe', async () => {
    const w = world()
    const built: Instance[] = []
    let land = (): void => {}
    const probing = new Promise<void>((resolve) => {
      land = resolve
    })
    const creating = w.devices.create(
      'board',
      deviceClass(built, () => ({ onProbe: () => probing })),
      {},
    )
    await settle()
    const first = nth(built, 0)
    await w.devices.decommission(first.device.id)
    land()
    await creating
    await later()
    expect(first.activated()).toBe(false)
    expect(first.probes()).toBe(1)
  })

  it('arms no retry in the place of its successor', async () => {
    const w = world()
    const built: Instance[] = []
    let land = (): void => {}
    const probing = new Promise<void>((resolve) => {
      land = resolve
    })
    // Never stamped: the first probe answers at once, the retry hangs until the spec lets it go.
    const behave = (generation: number): Behaviour => ({
      onProbe: async (instance) => {
        if (generation === 0 && instance.probes() > 1) await probing
      },
    })
    const { id } = await w.devices.create('board', deviceClass(built, behave), {})
    const first = nth(built, 0)
    for (let s = 0; first.probes() < 2 && s < 600; s += 1) await vi.advanceTimersByTimeAsync(1_000)
    expect(first.probes()).toBe(2)
    await w.devices.applyDerivedSpec(id, { config: { parts: 'one relay' } })
    const second = nth(built, 1)
    const retries = (): number =>
      w.lines.filter((line) => line.startsWith('Initial probe retry')).length
    const before = retries()
    land()
    await later()
    expect(first.probes()).toBe(2)
    // Every retry since is one of the live instance.
    expect(second.probes()).toBeGreaterThan(1)
    expect(retries() - before).toBe(second.probes() - 1)
  })
})

describe('an instance taken down while it registers', () => {
  it('leaves its successor alone when the hub refuses it late', async () => {
    const w = world()
    const built: Instance[] = []
    const Device = deviceClass(built, () => ({}))
    const held = hold(w, (c) => c.method === 'registerDevice' && c.input['name'] === 'build 1')
    const hang = w.hooks.onCall
    w.hooks.onCall = async (call) => {
      await hang(call)
      if (call.method === 'registerDevice' && call.input['name'] === 'build 1') {
        throw new Error('hub refused')
      }
    }
    const creating = w.devices.create('board', Device, {})
    const refused = expect(creating).rejects.toThrow('hub refused')
    await held.reached
    const { id } = nth(built, 0).device
    await w.devices.decommission(id)
    const successor = await w.devices.create('board', Device, {})
    held.release()
    await refused
    expect(w.registry.getById(id)).toBe(successor)
  })

  it('does not take the way to build the successor again', async () => {
    const w = world()
    const built: Instance[] = []
    const old = deviceClass(built, () => ({}))
    // Only the first register of all: the successor is a first build too.
    let registers = 0
    const held = hold(w, (c) => {
      if (c.method === 'registerDevice') registers += 1
      return c.method === 'registerDevice' && registers === 1
    })
    const creating = w.devices.create('board', old, {})
    await held.reached
    const { id } = nth(built, 0).device
    await w.devices.decommission(id)
    const fresh: Instance[] = []
    await w.devices.create(
      'board',
      deviceClass(fresh, () => ({})),
      {},
    )
    held.release()
    await creating
    await w.devices.applyDerivedSpec(id, { config: { parts: 'one relay' } })
    expect(built).toHaveLength(1)
    expect(fresh).toHaveLength(2)
  })
})

describe('a rebuild that could not be loaded', () => {
  it('is tried again when the same config is derived the next time, and only until it lands', async () => {
    const w = world()
    const built: Instance[] = []
    const { id } = await w.devices.create(
      'board',
      deviceClass(built, () => ({})),
      {},
    )
    w.hooks.onCall = ({ method }) => {
      if (method === 'loadRuntimeState') throw new Error('store busy')
    }
    const derived = { config: { parts: 'one relay' } }
    await expect(w.devices.applyDerivedSpec(id, derived)).rejects.toThrow()
    expect(w.rows.get(id)).toEqual({ parts: 'one relay' })
    expect(w.registry.getById(id)).toBe(nth(built, 0).device)
    w.hooks.onCall = () => {}
    await w.devices.applyDerivedSpec(id, derived)
    expect(built).toHaveLength(2)
    expect(w.registry.getById(id)).toBe(nth(built, 1).device)
    await w.devices.applyDerivedSpec(id, derived)
    expect(built).toHaveLength(2)
  })
})
