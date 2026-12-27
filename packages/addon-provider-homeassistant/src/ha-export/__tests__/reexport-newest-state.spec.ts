/**
 * A re-export publishes the newest known state.
 *
 * A pass awaits several reads per exported device. It used to read every state once, at its START,
 * and publish that at its END: a change that landed in between was published by its event and then
 * overwritten by the older reading, which stayed until the next periodic pass.
 *
 * The fake hub answers each state read with what it holds AT THAT MOMENT, so "the hub answered an
 * old state" and "the pass published an old answer" are told apart: the first test publishes a
 * correct state on the old code too, the others do not.
 *
 * Disarm: publish the snapshots read at the start of the pass and "a change during the pass",
 * "whose event was lost", "a change during the state read" and "a failed state read" fail; drop the `supersededSince` filter and
 * "a change during the state read" and "an occupancy change" fail.
 */
import { type IScopedLogger, makeInMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HaExportAddon } from '../ha-export.addon.js'
import { PushClient } from '../push-client.js'
import { ExportTargets, haExportTargetsKind, newTargetBody } from '../target-records.js'

const silent: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

const TARGET = 'hae_001'
const DEVICE = 10
const TOPIC = `dominevo/dominevo-${DEVICE}`

type Slice = Readonly<Record<string, unknown>>

interface Occupancy {
  readonly zones: readonly never[]
  readonly frame: { readonly totalObjects: number; readonly byClass: Slice }
}

interface Hooks {
  /** While the pass reads the device's bindings: after its first state read, before its announce. */
  onBindings?: () => void
  /** A state read made after the announce has captured its answer and has not returned it yet. */
  onLateStateRead?: () => void
  /** An occupancy read made after the announce has captured its answer and has not returned it. */
  onLateOccupancyRead?: () => void
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function harness(type: string, capName: string, initial: Slice) {
  const addon = new HaExportAddon()
  const published: { topic: string; value: string }[] = []
  const hooks: Hooks = {}
  let slice = initial
  let occupancy: Occupancy = { zones: [], frame: { totalObjects: 0, byClass: {} } }
  let announced = false

  const client = new PushClient({
    logger: silent,
    brokerId: TARGET,
    transport: async (message) => {
      if (message.type === 'entity_change') announced = true
      if (message.type !== 'batch') return
      for (const item of message.items) {
        if (item.type === 'state_update') published.push({ topic: item.topic, value: item.value })
      }
    },
  })

  const memory = makeInMemoryRecords('homeassistant-export')
  await memory.records.declare({ 'ha-export-targets': haExportTargetsKind })
  const handle = memory.records.kind(haExportTargetsKind)
  await handle.put({
    id: TARGET,
    data: { ...newTargetBody('Home'), connectionId: 'ha_001', devices: [String(DEVICE)] },
  })

  Reflect.set(addon, '_ctx', {
    logger: silent,
    api: {
      deviceManager: {
        listAll: {
          query: async () => [
            { id: DEVICE, name: 'Device', type, addonId: 'some-provider', features: [] },
          ],
        },
        getBindings: {
          query: async () => {
            hooks.onBindings?.()
            return { entries: [{ capName }] }
          },
        },
      },
      deviceState: {
        getAllSnapshots: {
          query: async () => {
            const answer = { [String(DEVICE)]: { [capName]: slice } }
            if (announced) hooks.onLateStateRead?.()
            return answer
          },
        },
      },
      zoneAnalytics: {
        getCurrentSnapshot: {
          query: async () => {
            const answer = occupancy
            if (announced) hooks.onLateOccupancyRead?.()
            return answer
          },
        },
      },
      notificationRules: { listDeviceMutes: { query: async () => ({ mutedDeviceIds: [] }) } },
    },
  })
  Reflect.set(addon, 'targetBook', await ExportTargets.load(handle))
  Reflect.set(addon, 'enabled', [TARGET])
  Reflect.set(addon, 'links', new Map([[TARGET, { brokerId: TARGET, client }]]))
  // Not under test: the connections, the component probe, the camera-only authorities and the
  // server-owned devices.
  Reflect.set(addon, 'refreshBrokers', async () => undefined)
  Reflect.set(addon, 'refreshComponentSupport', async () => undefined)
  Reflect.set(addon, 'readCameraStatuses', async () => new Map())
  Reflect.set(addon, 'readCameraFunctions', async () => null)
  Reflect.set(addon, 'buildSynthetic', async () => null)
  Reflect.set(addon, 'exposedNamesFor', async () => new Map())
  Reflect.set(addon, 'scheduleReadRetry', () => undefined)
  cleanups.push(() => client.dispose())

  const call = (name: string, ...args: unknown[]): unknown => {
    const fn: unknown = Reflect.get(addon, name)
    if (typeof fn !== 'function') throw new Error(`no ${name}`)
    return fn.call(addon, ...args)
  }

  return {
    hooks,
    published,
    /** One pass; everything it queued has been sent when this resolves. */
    pass: async (): Promise<void> => {
      announced = false
      await call('reconcile', 'periodic')
      await client.flush()
    },
    /** The hub's state changes; `event: 'lost'` is a dropped bus event. */
    change: (next: Slice, event: 'delivered' | 'lost'): void => {
      slice = next
      if (event === 'delivered') call('onSliceChanged', { deviceId: DEVICE, capName, slice: next })
    },
    changeOccupancy: (totalObjects: number): void => {
      occupancy = { zones: [], frame: { totalObjects, byClass: {} } }
      call('onZoneOccupancy', { deviceId: DEVICE, ...occupancy })
    },
    valuesOf: (entity: string): readonly string[] =>
      published.filter((p) => p.topic === `${TOPIC}/${entity}`).map((p) => p.value),
    lastError: (): unknown => Reflect.get(addon, 'lastError'),
    nextPassIsFull: (): boolean => {
      const gate: unknown = Reflect.get(addon, 'resync')
      const pending: unknown = Reflect.get(Object(gate), 'pending')
      return typeof pending === 'function' && pending.call(gate) === true
    },
  }
}

const ALARM_AWAY: Slice = { state: 'armed_away' }
const ALARM_OFF: Slice = { state: 'disarmed' }

const KINDS = [
  {
    type: 'alarm-panel',
    cap: 'alarm-panel',
    entity: 'alarm_panel',
    from: ALARM_AWAY,
    to: ALARM_OFF,
    before: 'armed_away',
    after: 'disarmed',
  },
  {
    type: 'sensor',
    cap: 'contact',
    entity: 'contact',
    from: { entryOpen: false },
    to: { entryOpen: true },
    before: 'false',
    after: 'true',
  },
] as const

describe.each(KINDS)('re-exporting a device that carries $cap', (kind) => {
  const start = () => harness(kind.type, kind.cap, kind.from)

  it('publishes what the hub answers when nothing changes during the pass', async () => {
    const h = await start()
    await h.pass()
    expect(h.valuesOf(kind.entity)).toEqual([kind.before])
    h.change(kind.to, 'delivered')
    await h.pass()
    expect(h.valuesOf(kind.entity)).toEqual([kind.before, kind.after])
  })

  it('keeps a change during the pass', async () => {
    const h = await start()
    await h.pass()
    h.hooks.onBindings = () => h.change(kind.to, 'delivered')
    await h.pass()
    expect(h.valuesOf(kind.entity)).toEqual([kind.before, kind.after])
  })

  it('publishes a change during the pass whose event was lost', async () => {
    const h = await start()
    await h.pass()
    h.hooks.onBindings = () => h.change(kind.to, 'lost')
    await h.pass()
    expect(h.valuesOf(kind.entity)).toEqual([kind.before, kind.after])
  })

  it('keeps a change during the state read, whose answer is already older', async () => {
    const h = await start()
    await h.pass()
    h.hooks.onLateStateRead = () => h.change(kind.to, 'delivered')
    await h.pass()
    expect(h.valuesOf(kind.entity)).toEqual([kind.before, kind.after])
  })

  it('publishes no state after a failed state read, and the next pass is a full one', async () => {
    const h = await start()
    h.hooks.onLateStateRead = () => {
      throw new Error('state unavailable')
    }
    await h.pass()
    expect(h.valuesOf(kind.entity)).toEqual([])
    expect(h.lastError()).toBe('state unavailable')
    expect(h.nextPassIsFull()).toBe(true)

    h.hooks.onLateStateRead = undefined
    await h.pass()
    expect(h.valuesOf(kind.entity)).toEqual([kind.before])
  })
})

describe('re-exporting a camera', () => {
  it('keeps an occupancy change that overtook the occupancy read', async () => {
    const h = await harness('camera', 'zone-analytics', {})
    await h.pass()
    const before = h.published.length
    h.hooks.onLateOccupancyRead = () => h.changeOccupancy(3)
    await h.pass()
    const last = new Map(h.published.slice(before).map((p) => [p.topic, p.value]))
    expect([...last.values()]).toContain('3')
    expect([...last.values()]).not.toContain('0')
  })
})
