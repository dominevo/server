/**
 * An opening across a restart, end to end: a Matter node -> the provider's slice -> the
 * transition gate -> the alarm's lock keeper and a dwell ("open longer than 10 min").
 *
 * The slices are the ones the Matter provider really writes, over a scripted node.
 */
import { DeviceType, EVENT_KIND_BY_CAP, sensorChangedAtOf, sensorLevelOf } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activeEndpoint,
  FIXTURE_DEVICE_ID,
} from '../../../../addon-matter-broker/src/__tests__/matter-device-fixture.js'
import {
  controllerOf,
  type ScriptedAttribute,
  scriptedNode,
} from '../../../../addon-matter-broker/src/__tests__/matter-scripted-node.js'
import { matterNodes } from '../../../../addon-matter-broker/src/matter-gateway.js'
import { SensorTransitionGate } from '../../pipeline-analytics/services/sensor-transition-gate.js'
import {
  alarmLockChangeFromSensorEvent,
  alarmLockReadingFrom,
} from '../alarm/alarm-lock-reading.js'
import { lockWorld, reading } from '../alarm/__tests__/alarm-lock-world.js'
import { type DwellRuleSpec, SensorDwellWatcher } from '../sensor-dwell-watcher.js'

const HOURS_AGO = 1_700_000_000_000
const NOW = HOURS_AGO + 6 * 3_600_000
const TEN_MIN = 600_000
/** `vi.waitFor` moves the clock a little while it polls. */
const SLACK = 5_000

type Slice = Readonly<Record<string, unknown>>

interface Kind {
  readonly cap: 'lock-control' | 'contact'
  readonly type: DeviceType
  readonly attribute: ScriptedAttribute | undefined
  readonly open: number | boolean
  readonly closed: number | boolean
  readonly slice: (open: boolean) => Slice
}

const LOCK: Kind = {
  cap: 'lock-control',
  type: DeviceType.Lock,
  attribute: undefined,
  open: 2,
  closed: 1,
  slice: (open) => ({ state: open ? 'unlocked' : 'locked' }),
}
const CONTACT: Kind = {
  cap: 'contact',
  type: DeviceType.Sensor,
  attribute: { clusterId: 0x45, attributeId: 0, behavior: 'booleanState', field: 'stateValue' },
  open: false,
  closed: true,
  slice: (open) => ({ entryOpen: open }),
}

const RULE: DwellRuleSpec = {
  ruleId: 'r1',
  state: 'raised',
  afterMs: TEN_MIN,
  notifyOnEnd: false,
}

/** What lives in the hub process: the gate, the alarm with the panel armed, and the dwell. */
function hub(kind: Kind) {
  const eventKind = EVENT_KIND_BY_CAP[kind.cap]?.kind ?? ''
  const gate = new SensorTransitionGate({ startedAtMs: Date.now(), now: () => Date.now() })
  const alarm = lockWorld([FIXTURE_DEVICE_ID])
  alarm.reads.set(FIXTURE_DEVICE_ID, reading('locked', { changedAt: HOURS_AGO }))
  alarm.arm()
  running.push(alarm.keeper)
  const dwell = new SensorDwellWatcher()
  const events: Slice[] = []
  const dwellReads = (slice: Slice): void => {
    dwell.observe(
      RULE,
      { sensorId: FIXTURE_DEVICE_ID, kind: eventKind },
      { level: sensorLevelOf(eventKind, slice), changedAt: sensorChangedAtOf(eventKind, slice) },
      Date.now(),
      'read',
    )
  }
  return {
    alarm,
    events,
    slice: (slice: Slice): void => {
      if (gate.observe(FIXTURE_DEVICE_ID, kind.cap, slice).changed) {
        events.push(slice)
        const change = alarmLockChangeFromSensorEvent(eventKind, slice)
        if (change !== null) alarm.keeper.observe(FIXTURE_DEVICE_ID, change, Date.now())
      }
      // The dwell reads the slice itself: an event is only a nudge.
      dwellReads(slice)
    },
    dueAt: (at: number): number => dwell.due(new Map([[RULE.ruleId, RULE]]), at).length,
    /** What the alarm holds of the lock and its door. */
    held: (): Slice => Object(alarm.saved.at(0)),
  }
}

type Hub = ReturnType<typeof hub>

const running: { stop: () => Promise<void> | void }[] = []

/** The provider process: it starts over `restored` and reads a node that is at `holds`. */
async function provider(
  kind: Kind,
  to: Hub,
  input: { readonly open: boolean; readonly restored?: Slice },
) {
  const fx = await activeEndpoint({
    type: kind.type,
    capabilities: [kind.cap],
    ...(input.restored !== undefined ? { restored: { [kind.cap]: input.restored } } : {}),
  })
  const status: unknown = Reflect.get(fx.providers.get(kind.cap) ?? {}, 'getStatus')
  if (typeof status !== 'function') throw new Error(`no ${kind.cap}`)
  const slice = async (): Promise<Slice> => ({ ...Object(await status({})) })
  let last = ''
  const publish = async (): Promise<void> => {
    const now = await slice()
    if (JSON.stringify(now) === last) return
    last = JSON.stringify(now)
    to.slice(now)
  }
  await publish()
  const node = scriptedNode<number | boolean>(
    input.open ? kind.open : kind.closed,
    undefined,
    kind.attribute,
  )
  const controller = controllerOf(node.peer)
  controller.subscribe((r) => {
    matterNodes.recordAttribute('b1', r)
    void publish()
  })
  await controller.start()
  await vi.waitFor(() => expect(node.established()).toBe(1))
  running.push(controller)
  return { node, slice }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(async () => {
  for (const one of running.splice(0)) await one.stop()
  matterNodes.clear()
  vi.useRealTimers()
})

const closedBefore = (kind: Kind): Slice => ({ ...kind.slice(false), lastChangedAt: HOURS_AGO })
const openBefore = (kind: Kind): Slice => ({ ...kind.slice(true), lastChangedAt: HOURS_AGO })

function expectOneOpening(to: Hub, kind: Kind, since: number): void {
  expect(to.events).toEqual([expect.objectContaining(kind.slice(true))])
  const stamped = Number(to.events[0]?.['lastChangedAt'])
  expect(stamped).toBeGreaterThanOrEqual(since)
  expect(stamped).toBeLessThan(since + SLACK)
  expect(to.held()).toMatchObject(
    kind === LOCK ? { state: 'unlocked', changedAt: stamped } : { contactOpen: true },
  )
  expect(to.dueAt(since + TEN_MIN - 1)).toBe(0)
  expect(to.dueAt(since + TEN_MIN + SLACK)).toBe(1)
}

describe.each([
  ['lock', LOCK],
  ['contact', CONTACT],
])('an opening across a restart: %s', (_name, kind) => {
  it('opened while the addon restarted, the gate alive: one opening, now', async () => {
    const to = hub(kind)
    to.slice(closedBefore(kind))
    vi.setSystemTime(NOW + 60_000)
    await provider(kind, to, { open: true, restored: closedBefore(kind) })
    await vi.waitFor(() => expect(to.events).toHaveLength(1))
    expectOneOpening(to, kind, NOW + 60_000)
  })

  it('opened while the whole hub restarted, the gate fresh: one opening, now', async () => {
    const to = hub(kind)
    await provider(kind, to, { open: true, restored: closedBefore(kind) })
    await vi.waitFor(() => expect(to.events).toHaveLength(1))
    expectOneOpening(to, kind, NOW)
  })

  it.each([
    ['the addon', true],
    ['the hub', false],
  ])('already open before %s restarted: silent, and as old as it was', async (_who, alive) => {
    const to = hub(kind)
    if (alive) to.slice(openBefore(kind))
    const { slice } = await provider(kind, to, { open: true, restored: openBefore(kind) })
    expect(await slice()).toMatchObject({ ...kind.slice(true), lastChangedAt: HOURS_AGO })
    expect(to.events).toEqual([])
    expect(to.dueAt(NOW)).toBe(1)
  })

  it('opened while the link was lost, and the answer after it broke off: one opening', async () => {
    const to = hub(kind)
    const { node } = await provider(kind, to, { open: false, restored: closedBefore(kind) })
    expect(to.events).toEqual([])
    vi.setSystemTime(NOW + 60_000)
    node.holds = kind.open
    node.breaks = ['after-cluster']
    node.lose()
    await vi.waitFor(() => expect(to.events).toHaveLength(1), 5_000)
    expectOneOpening(to, kind, NOW + 60_000)
  })

  it('newly added and already open: silent, and the dwell counts from now', async () => {
    const to = hub(kind)
    const { slice } = await provider(kind, to, { open: true })
    expect(await slice()).toMatchObject({ ...kind.slice(true), lastChangedAt: 1 })
    expect(to.events).toEqual([])
    expect(to.dueAt(NOW + TEN_MIN - 1)).toBe(0)
    expect(to.dueAt(NOW + TEN_MIN + SLACK)).toBe(1)
  })
})

it('a lock the alarm holds as locked, found open at an unknown time: its next read believes it', async () => {
  const to = hub(LOCK)
  await vi.waitFor(() => expect(to.held()).toMatchObject({ state: 'locked', changedAt: HOURS_AGO }))
  const { slice } = await provider(LOCK, to, { open: true })
  const found = await slice()
  expect(found).toMatchObject({ state: 'unlocked', lastChangedAt: 1 })
  to.alarm.reads.set(FIXTURE_DEVICE_ID, alarmLockReadingFrom({ 'lock-control': found }))
  await to.alarm.keeper.reconcile()
  expect(to.held()).toMatchObject({ state: 'unlocked' })
})
