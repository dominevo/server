/**
 * Who opened the lock is looked up BESIDE its edge (planning#1683), through the REAL centre and the
 * REAL panel: the alarm and the rules act on the edge at once, the text of a notification waits,
 * and nothing is lost or told out of order when the search is slow or fails.
 */
import { DeviceType, NcRuleInputSchema, type SensorEvent } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makePanelContext, TEST_PANEL_ID } from '../alarm/__tests__/panel-test-context.js'
import { NcAlarmPanelDevice } from '../alarm/alarm-panel-device.js'
import { ncAlarmPanelPort } from '../alarm/alarm-panel-port.js'
import type { NcSendInput } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import type { NcLockCommandBy } from '../lock-opener.js'
import { LOCK_OPENER_HOLD_MS, NcLockOpenerWait } from '../lock-opener-wait.js'
import type { NcOutboxEntry } from '../outbox.js'
import { resolvePruneWindows } from '../prune-windows.js'
import { capAction, makeFakeActions } from './fake-actions.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeLogRecorder } from './grouped-harness.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const T0 = Date.UTC(2026, 0, 1, 22, 0, 0)
const FRONT = 501
const BACK = 502
const NAMES: Readonly<Record<number, string>> = {
  [TEST_PANEL_ID]: 'Panel',
  [FRONT]: 'Front lock',
  [BACK]: 'Back lock',
}
const anna: NcLockCommandBy = { kind: 'named', name: 'Anna' }

const centers: NotificationCenter[] = []
const panels: NcAlarmPanelDevice[] = []

beforeEach(() => {
  vi.useFakeTimers({
    now: T0,
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  })
})
afterEach(async () => {
  for (const p of panels.splice(0)) p.stopCountdown()
  await Promise.all(centers.splice(0).map((c) => c.stop()))
  vi.useRealTimers()
})

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

interface World {
  readonly panel: NcAlarmPanelDevice
  readonly edge: (deviceId: number, state: string, lookup?: Promise<NcLockCommandBy | null>) => void
  /** What was sent once every queued row had its chance. */
  readonly told: () => Promise<readonly string[]>
}

async function world(): Promise<World> {
  const sends: NcSendInput[] = []
  const { ctx } = makePanelContext({ exitDelaySec: 0, entryDelaySec: 0 }, [])
  const panel = new NcAlarmPanelDevice(ctx)
  panels.push(panel)
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: makeNcRecords().records,
    logger: makeLogRecorder().logger,
    pruneWindows: async () => resolvePruneWindows({}),
    now: () => Date.now(),
    dispatcher: {
      listTargets: async () => [
        { id: 'phone', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
      ],
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async (id: number) => NAMES[id] ?? null,
      sleep: async () => undefined,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () =>
      Object.entries(NAMES).map(([id, name]) => ({
        deviceId: Number(id),
        type: Number(id) === TEST_PANEL_ID ? DeviceType.AlarmPanel : DeviceType.Lock,
        name,
        isCamera: false,
      })),
    actions: makeFakeActions(() => undefined),
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  center.setAlarmPanel(ncAlarmPanelPort(panel))
  panel.setPublishHook((report) => center.onAlarmPublish(report))
  const provider = center.buildProvider()
  const caller = { userId: 'admin', isAdmin: true }
  const rule = (over: Record<string, unknown>) =>
    provider.createRule({
      caller,
      rule: NcRuleInputSchema.parse({
        delivery: 'device-event',
        targets: [{ targetId: 'phone' }],
        throttle: { cooldownSec: 0, scope: 'rule-device' },
        ...over,
      }),
    })
  await rule({ name: 'Locks', conditions: { devices: [FRONT, BACK], sensorKinds: ['lock'] } })
  await rule({
    name: 'Night watch',
    conditions: {
      devices: [FRONT],
      sensorKinds: ['lock'],
      sensorTransition: 'raised',
      deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_night'] },
    },
    actions: { onTrigger: [capAction(TEST_PANEL_ID, 'alarm.trigger')] },
  })
  let nextId = 0
  return {
    panel,
    edge: (deviceId, state, lookup) => {
      nextId += 1
      const event: SensorEvent = {
        id: `ev-${nextId}`,
        deviceId,
        sourceDeviceId: deviceId,
        kind: 'lock',
        value: { state, lastChangedAt: Date.now() },
        timestamp: Date.now(),
      }
      center.onSensorEventPersisted(
        event,
        undefined,
        lookup === undefined ? undefined : { lockCommandBy: lookup },
      )
    },
    told: async () => {
      await flush()
      await center.runDrainTickForTest()
      await flush()
      return sends.map((s) => s.notification.title ?? '')
    },
  }
}

const never = new Promise<NcLockCommandBy | null>(() => undefined)

describe('the alarm does not wait for who opened the lock', () => {
  it('a rule that presses the panel fires on the edge, the search still running', async () => {
    const w = await world()
    await w.panel.armWith('night')
    await flush()
    w.edge(FRONT, 'unlocked', never)
    await flush()
    expect(w.panel.currentState()).toBe('triggered')
    expect(Date.now()).toBe(T0)
  })
})

describe('the text of a notification waits for the name', () => {
  it('and carries it once it is here', async () => {
    const w = await world()
    let answer: (by: NcLockCommandBy | null) => void = () => undefined
    w.edge(FRONT, 'unlocked', new Promise((resolve) => (answer = resolve)))
    expect(await w.told()).toEqual([])
    answer(anna)
    expect(await w.told()).toEqual(['Front lock opened by Anna'])
  })

  it('a name that was known before the rule was judged is in the row from the start', async () => {
    const w = await world()
    w.edge(FRONT, 'unlocked', Promise.resolve(anna))
    expect(await w.told()).toEqual(['Front lock opened by Anna'])
  })

  it('the locking after it is told after it; another lock waits for nobody', async () => {
    const w = await world()
    let answer: (by: NcLockCommandBy | null) => void = () => undefined
    w.edge(FRONT, 'unlocked', new Promise((resolve) => (answer = resolve)))
    w.edge(FRONT, 'locked')
    w.edge(BACK, 'unlocked')
    expect(await w.told()).toEqual(['Back lock opened, not known by whom'])
    answer(null)
    expect((await w.told()).slice(1)).toEqual([
      'Front lock opened, not known by whom',
      'Front lock locked',
    ])
  })

  it('a search that fails, or never ends, costs the name and not the notification', async () => {
    const w = await world()
    w.edge(FRONT, 'unlocked', Promise.reject(new Error('store down')))
    expect(await w.told()).toEqual(['Front lock opened, not known by whom'])
    w.edge(BACK, 'unlocked', never)
    await flush()
    await vi.advanceTimersByTimeAsync(LOCK_OPENER_HOLD_MS - 1)
    expect(await w.told()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await w.told()).at(-1)).toBe('Back lock opened, not known by whom')
  })
})

describe('NcLockOpenerWait', () => {
  const row = (over: Partial<NcOutboxEntry['payload']> = {}): NcOutboxEntry => ({
    id: 'r',
    ruleId: 'r',
    targetId: 't',
    deviceId: FRONT,
    recordKind: 'device-event',
    recordId: '7',
    status: 'pending',
    attempts: 0,
    createdAt: T0,
    updatedAt: T0,
    nextAttemptAt: T0,
    payload: {
      ruleName: 'Locks',
      delivery: 'device-event',
      priority: 3,
      media: 'none',
      subject: { deviceId: FRONT, className: 'lock', zones: [], timestamp: T0 },
      ...over,
    },
  })
  const waiting = (): NcLockOpenerWait => {
    const wait = new NcLockOpenerWait(() => undefined)
    wait.note(
      { id: '7', deviceId: FRONT, sourceDeviceId: FRONT, kind: 'lock', value: {}, timestamp: T0 },
      never,
    )
    return wait
  }

  it('never holds the push of an intrusion, nor a detection that shares the row number', () => {
    expect(waiting().holds(row())).toBe(true)
    expect(waiting().holds(row({ alarmIntrusion: { locations: [] } }))).toBe(false)
    expect(waiting().holds({ ...row(), recordKind: 'object-event' })).toBe(false)
  })
})
