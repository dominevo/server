/**
 * The alarm's own lock commands (D1296), through the REAL centre and the REAL panel.
 *
 * The case this guards: the command moves the bolt, it meets something, and within six seconds the
 * lock reports `locking`, `unlocked`, `jammed`. A rule that watches the same lock while armed matches every one of them. None may press the panel, run a siren
 * action or push; a door that really opens in those same seconds must.
 */
import { makeNcRecords } from './support/nc-test-deps.js'
import {
  type ActionEntry,
  DeviceType,
  type LockState,
  NcRuleInputSchema,
  type SensorEvent,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  makePanelContext,
  type NcTestLogLine,
  TEST_PANEL_ID,
} from '../alarm/__tests__/panel-test-context.js'
import type { NcAlarmOpenDevice } from '../alarm/alarm-arm-guard.js'
import { alarmLockReadingFrom, type NcAlarmLockReading } from '../alarm/alarm-lock-reading.js'
import { readAlarmOpenings } from '../alarm/alarm-openings.js'
import { NcAlarmPanelDevice } from '../alarm/alarm-panel-device.js'
import { ncAlarmPanelPort } from '../alarm/alarm-panel-port.js'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { DEFAULT_RULE_RELOAD_INTERVAL_MS } from '../boot-lifecycle.js'
import { NotificationCenter } from '../index.js'
import { resolvePruneWindows } from '../prune-windows.js'
import { capAction, type FakeActuation, makeFakeActions } from './fake-actions.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { type LoggedLine, makeLogRecorder } from './grouped-harness.js'

const T0 = Date.UTC(2026, 0, 1, 22, 0, 0)
const FRONT = 501
const BACK = 502
const WINDOW = 503
const SHUTTER = 504
const SIREN = 505

const NAMES: Readonly<Record<number, string>> = {
  [TEST_PANEL_ID]: 'Allarme',
  [FRONT]: 'Front lock',
  [BACK]: 'Back lock',
  [WINDOW]: 'Hall window',
  [SHUTTER]: 'Hall shutter',
  [SIREN]: 'Siren',
}
const TYPES: Readonly<Record<number, DeviceType>> = {
  [TEST_PANEL_ID]: DeviceType.AlarmPanel,
  [FRONT]: DeviceType.Lock,
  [BACK]: DeviceType.Lock,
  [WINDOW]: DeviceType.Sensor,
  [SHUTTER]: DeviceType.Cover,
  [SIREN]: DeviceType.Siren,
}
const TARGETS: readonly NcTargetRef[] = [
  { id: 'tgt-phone', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
]

type SystemKinds = NonNullable<
  ReturnType<typeof NcRuleInputSchema.parse>['conditions']['systemEvent']
>['kinds']

interface WorldOptions {
  /** What the household's alarm rule hears. Empty = no such rule. */
  readonly hears?: SystemKinds
  /** The devices that rule is scoped to. */
  readonly scopedTo?: readonly number[]
  readonly cooldownSec?: number
  readonly template?: string
  readonly config?: Record<string, unknown>
  readonly open?: readonly NcAlarmOpenDevice[]
  /** The devices' runtime slices: the arm check and the lock keeper then read these, as in production. */
  readonly slices?: ReadonlyMap<number, Readonly<Record<string, unknown>>>
  /** Devices the directory says are offline. */
  readonly offline?: readonly number[]
  /** false = the centre has not lent the panel its lock ports. */
  readonly keeps?: boolean
  /** The household's rule only works while armed for the night: an alarm rule. */
  readonly whileArmed?: boolean
  /** Devices the directory does not know yet. */
  readonly unplaced?: readonly number[]
  /** The rule that watches the sensors names no kind: it matches every event of a device. */
  readonly everyKind?: boolean
  /** That rule fires only on this edge of the sensor. */
  readonly edge?: 'raised'
  /** The Actions beside the ones of the spec, as stored now; the rules are read again at the real pace. */
  readonly storedActions?: () => readonly ActionEntry[]
}

interface World {
  readonly center: NotificationCenter
  readonly panel: NcAlarmPanelDevice
  readonly config: Record<string, unknown>
  readonly sends: NcSendInput[]
  readonly commands: FakeActuation[]
  readonly ruleActions: FakeActuation[]
  readonly lines: LoggedLine[]
  readonly panelLines: NcTestLogLine[]
  readonly secured: NcAlarmOpenDevice[]
  readonly state: Map<number, NcAlarmLockReading>
  lock(deviceId: number, state: LockState): void
  contact(deviceId: number, open: boolean): void
  /** An event persisted now about something that happened at `at`. */
  emitAt(
    deviceId: number,
    kind: SensorEvent['kind'],
    value: Record<string, unknown>,
    at: number,
  ): void
  run(seconds: number): Promise<void>
  /** The household's words, without the watching rule's own pushes. */
  told(): readonly string[]
}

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

let nextId = 1

async function world(options: WorldOptions = {}): Promise<World> {
  const {
    hears = ['alarm-triggered', 'alarm-pending', 'alarm-armed'],
    config = { exitDelaySec: 0, entryDelaySec: 0, triggeredDurationSec: 20 },
  } = options
  const sends: NcSendInput[] = []
  const commands: FakeActuation[] = []
  const ruleActions: FakeActuation[] = []
  const secured: NcAlarmOpenDevice[] = []
  const recording = makeLogRecorder()
  const panelLines: NcTestLogLine[] = []
  const state = new Map<number, NcAlarmLockReading>(
    [FRONT, BACK].map((id) => [
      id,
      { state: 'unlocked', contactOpen: null, changedAt: T0 - 172_800_000, operation: null },
    ]),
  )
  const { ctx } = makePanelContext(config, panelLines)
  const panel = new NcAlarmPanelDevice(ctx)
  panels.push(panel)
  const fakeActions = makeFakeActions((actuation) => ruleActions.push(actuation))
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: makeNcRecords().records,
    logger: recording.logger,
    pruneWindows: async () => resolvePruneWindows({}),
    now: () => Date.now(),
    dispatcher: {
      listTargets: async () => TARGETS,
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
      Object.entries(TYPES)
        .filter(([id]) => options.unplaced?.includes(Number(id)) !== true)
        .map(([id, type]) => ({
          deviceId: Number(id),
          type,
          name: NAMES[Number(id)] ?? id,
          isCamera: false,
          ...(options.offline !== undefined
            ? { online: !options.offline.includes(Number(id)) }
            : {}),
        })),
    readAlarmLock: async (deviceId) =>
      options.slices !== undefined
        ? (alarmLockReadingFrom(options.slices.get(deviceId) ?? {}) ?? 'not-a-lock')
        : (state.get(deviceId) ?? 'not-a-lock'),
    ...(options.slices !== undefined
      ? {
          readDeviceOpenings: (ids: readonly number[]) =>
            readAlarmOpenings(ids, async (id) => options.slices?.get(id) ?? {}, recording.logger),
        }
      : {}),
    actuate: async (input) => {
      commands.push({ deviceId: input.deviceId, cap: input.cap, method: input.method })
    },
    actions: {
      ...fakeActions,
      list: async () => [...(await fakeActions.list()), ...(options.storedActions?.() ?? [])],
    },
    drainIntervalMs: 3_600_000,
    ...(options.storedActions === undefined ? { ruleReloadIntervalMs: 3_600_000 } : {}),
  })
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  center.setAlarmPanel(ncAlarmPanelPort(panel))
  panel.setPublishHook((report) => center.onAlarmPublish(report))
  const guard = center.alarmArmGuard()
  panel.setArmGuard({
    openings: async (mode) =>
      options.slices !== undefined
        ? guard.openings(mode)
        : { open: options.open ?? [], unknown: [] },
    secureOnArm: (devices) => {
      secured.push(...devices)
      return guard.secureOnArm(devices)
    },
    announceRefusal: (input) => guard.announceRefusal(input),
    announceCheckFailed: (input) => guard.announceCheckFailed(input),
  })
  if (options.keeps !== false) panel.setLockPorts(center.alarmLockPorts())
  const provider = center.buildProvider()
  const caller = { userId: 'admin', isAdmin: true }
  if (hears.length > 0) {
    await provider.createRule({
      caller,
      rule: NcRuleInputSchema.parse({
        name: 'Household',
        delivery: 'system-event',
        groupWithinSec: 0,
        conditions: {
          systemEvent: { kinds: hears },
          ...(options.scopedTo !== undefined ? { devices: options.scopedTo } : {}),
          ...(options.whileArmed === true
            ? { deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_night'] } }
            : {}),
        },
        targets: [{ targetId: 'tgt-phone' }],
        throttle: { cooldownSec: options.cooldownSec ?? 0, scope: 'rule' },
        actions: { onTrigger: [capAction(SIREN, 'siren.trigger')] },
        ...(options.template !== undefined ? { template: { body: options.template } } : {}),
      }),
    })
  }
  await provider.createRule({
    caller,
    rule: NcRuleInputSchema.parse({
      name: 'Night watch',
      delivery: 'device-event',
      conditions: {
        devices: [FRONT, BACK, WINDOW, SHUTTER],
        ...(options.everyKind === true
          ? {}
          : { sensorKinds: ['lock', 'contact', 'cover', 'tamper'] }),
        deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_night'] },
        ...(options.edge !== undefined ? { sensorTransition: options.edge } : {}),
      },
      targets: [{ targetId: 'tgt-phone' }],
      throttle: { cooldownSec: 0, scope: 'rule-device' },
      actions: { onTrigger: [capAction(TEST_PANEL_ID, 'alarm.trigger')] },
    }),
  })
  const run = async (seconds: number): Promise<void> => {
    for (let s = 0; s < seconds; s += 1) {
      await flush()
      await vi.advanceTimersByTimeAsync(1_000)
    }
    await flush()
    await center.runDrainTickForTest()
    await flush()
  }
  const emit = (
    deviceId: number,
    kind: SensorEvent['kind'],
    value: Record<string, unknown>,
    at: number = Date.now(),
  ): void => {
    nextId += 1
    center.onSensorEventPersisted({
      id: `ev-${nextId}`,
      deviceId,
      sourceDeviceId: deviceId,
      kind,
      value: { ...value, lastChangedAt: at },
      timestamp: at,
    })
  }
  return {
    center,
    panel,
    config,
    sends,
    commands,
    ruleActions,
    lines: recording.lines,
    panelLines,
    secured,
    state,
    lock: (deviceId, word) => {
      state.set(deviceId, {
        state: word,
        contactOpen: state.get(deviceId)?.contactOpen ?? null,
        changedAt: Date.now(),
        operation: null,
      })
      emit(deviceId, 'lock', { state: word })
    },
    contact: (deviceId, open) => {
      const before = state.get(deviceId)
      if (before !== undefined) state.set(deviceId, { ...before, contactOpen: open })
      emit(deviceId, 'contact', { entryOpen: open })
    },
    emitAt: emit,
    run,
    told: () => sends.map((s) => s.notification.title ?? ''),
  }
}

/** The bolt moves, meets something, springs back and reports the jam: six seconds. */
async function jams(w: World, deviceId: number): Promise<void> {
  w.lock(deviceId, 'locking')
  await w.run(5)
  w.lock(deviceId, 'unlocked')
  await w.run(1)
  w.lock(deviceId, 'jammed')
  await w.run(3)
}

/** An event the lock itself sends, beside its state. */
function sends(w: World, deviceId: number, eventType: string, method?: string): void {
  const at = Date.now()
  const principal = { kind: 'lock-user', userRef: '1', name: null, method, source: 'lock' }
  const lastEvent = {
    deviceId,
    eventType,
    data: {},
    timestamp: at,
    seq: 1,
    ...(method !== undefined ? { principal } : {}),
  }
  w.emitAt(deviceId, 'device-event', { eventTypes: [eventType], lastEvent }, at)
}

const locksSent = (w: World): readonly number[] =>
  w.commands.filter((c) => c.cap === 'lock-control').map((c) => c.deviceId)

describe('the siren question', () => {
  it('our own command that jams presses nothing, runs no siren action and pushes nothing', async () => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(1)
    expect(locksSent(w)).toEqual([FRONT, BACK])
    await jams(w, FRONT)
    expect(w.panel.currentState()).toBe('armed_night')
    expect(w.ruleActions.filter((a) => a.deviceId === TEST_PANEL_ID)).toEqual([])
    expect(w.told().filter((t) => t.includes('Night watch'))).toEqual([])
    const ignored = w.panelLines.filter((l) => l.message.startsWith('alarm trigger ignored'))
    expect(ignored.length).toBeGreaterThan(0)
    expect(new Set(ignored.map((l) => l.deviceId))).toEqual(new Set([FRONT]))
  })

  it.each<[string, (w: World) => void]>([
    ['the door-open word of the lock', (w) => w.lock(FRONT, 'door-open')],
    ['the contact on the lock', (w) => w.contact(FRONT, true)],
    ['another sensor', (w) => w.contact(WINDOW, true)],
    ['another lock, not being commanded', (w) => w.lock(BACK, 'unlocked')],
  ])('a real opening in the same seconds sets it off: %s', async (name, opens) => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(1)
    // The other lock is done; only the front one is still moving.
    w.lock(BACK, 'locking')
    await w.run(1)
    w.lock(BACK, 'locked')
    await w.run(12)
    w.lock(FRONT, 'locking')
    await w.run(3)
    w.lock(FRONT, 'unlocked')
    await w.run(1)
    expect(w.panel.currentState(), name).toBe('armed_night')
    opens(w)
    await w.run(1)
    expect(w.panel.currentState(), name).toBe('triggered')
  })

  it('once the window is over, the same lock sets it off again', async () => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(1)
    w.lock(FRONT, 'locking')
    await w.run(1)
    w.lock(FRONT, 'locked')
    await w.run(15)
    w.lock(FRONT, 'unlocked')
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })
})

describe('a lock that reads locked when the alarm is armed', () => {
  it('is sent nothing, and an unlock seconds later sets the alarm off', async () => {
    const w = await world()
    w.lock(FRONT, 'locked')
    await w.panel.armWith('night')
    await w.run(2)
    expect(locksSent(w)).toEqual([BACK])
    w.lock(FRONT, 'unlocked')
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })
})

describe('a lock the directory cannot name yet', () => {
  it('its jam after our command is still ours', async () => {
    const w = await world({ unplaced: [FRONT] })
    await w.panel.armWith('night')
    await w.run(1)
    expect(locksSent(w)).toContain(FRONT)
    await jams(w, FRONT)
    expect(w.panel.currentState()).toBe('armed_night')
  })
})

describe('what is never held as our own move', () => {
  it.each<
    [
      string,
      NcAlarmLockReading['state'],
      boolean | null,
      SensorEvent['kind'],
      Record<string, unknown>,
    ]
  >([
    ['the door-open word', 'door-open', null, 'lock', { state: 'door-open' }],
    ['the contact on the lock', 'locked', true, 'contact', { entryOpen: true }],
  ])('a door already read as open, whose event comes later: %s', async (_name, state, contactOpen, kind, value) => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(3)
    const at = Date.now()
    w.state.set(FRONT, { state, contactOpen, changedAt: at, operation: null })
    await w.run(3)
    w.emitAt(FRONT, kind, value, at)
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })

  it.each([5, 60])('tamper on the lock, %i seconds after the command', async (after) => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(after)
    w.emitAt(FRONT, 'tamper', { tampered: true, detected: true }, Date.now())
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })

  it('an unlock with a code while the window of a failure is still open', async () => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(1)
    await jams(w, FRONT)
    await w.run(10)
    const at = Date.now()
    const principal = { kind: 'lock-user', userRef: '1', name: null, method: 'pin', source: 'lock' }
    w.emitAt(
      FRONT,
      'lock',
      { state: 'unlocked', lastOperation: { operation: 'unlock', at, principal } },
      at,
    )
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })
})

describe('a lock that sends its own events, watched by a rule that names no kind', () => {
  const running = async (): Promise<World> => {
    const w = await world({ everyKind: true })
    await w.panel.armWith('night')
    await w.run(2)
    w.lock(FRONT, 'locking')
    await w.run(2)
    return w
  }

  it.each([
    ['locked', undefined],
    ['locked', 'remote'],
    ['alarm-jammed', undefined],
    ['door-jammed', undefined],
    ['unlocked', undefined],
    ['unlocked', 'manual'],
  ])('%s (%s) after our command sets nothing off', async (eventType, method) => {
    const w = await running()
    sends(w, FRONT, eventType, method)
    await w.run(1)
    expect(w.panel.currentState()).toBe('armed_night')
    expect(w.ruleActions.filter((a) => a.deviceId === TEST_PANEL_ID)).toEqual([])
    expect(w.panelLines.some((l) => l.message.startsWith('alarm trigger ignored'))).toBe(true)
  })

  it.each([
    ['unlocked', 'pin'],
    ['unlocked', 'remote'],
    ['alarm-forced-open', undefined],
    ['alarm-tamper', undefined],
    ['door-opened', undefined],
    ['door-forced-open', undefined],
    ['alarm-wrong-code-lockout', undefined],
  ])('%s (%s) in the same seconds sets it off', async (eventType, method) => {
    const w = await running()
    sends(w, FRONT, eventType, method)
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })

  it('an unlock with a code counts although the clock of the lock is behind', async () => {
    const w = await running()
    const at = Date.now()
    const principal = { kind: 'lock-user', userRef: '1', name: null, method: 'pin', source: 'lock' }
    const lastEvent = {
      deviceId: FRONT,
      eventType: 'unlocked',
      data: {},
      timestamp: at - 30_000,
      seq: 1,
      principal,
    }
    w.emitAt(FRONT, 'device-event', { eventTypes: ['unlocked'], lastEvent }, at)
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })

  it('the lock event alone confirms the command, while the state still says locking', async () => {
    const w = await running()
    sends(w, FRONT, 'locked')
    await w.run(60)
    expect(w.told()).not.toContain('Front lock: not locked')
    const said = w.panelLines.filter((l) => l.deviceId === FRONT).map((l) => l.message)
    expect(said).toContain('alarm lock command: locked')
  })
})

describe('a lock that reports late', () => {
  it.each([
    ['said locked at once', true],
    ['said nothing at all', false],
  ])('its unlocked 50 seconds after the command does not set it off: it %s', async (_name, says) => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(1)
    if (says) w.lock(FRONT, 'locked')
    await w.run(50)
    w.lock(FRONT, 'unlocked')
    await w.run(1)
    expect(w.panel.currentState()).toBe('armed_night')
    await w.run(10)
    expect(w.told()).toContain('Front lock: not locked')
  })
})

describe('telling the household', () => {
  const jamOf = async (options: WorldOptions): Promise<World> => {
    const w = await world(options)
    await w.panel.armWith('night')
    await w.run(1)
    w.sends.splice(0)
    w.ruleActions.splice(0)
    await jams(w, FRONT)
    return w
  }

  it('names the lock, through a rule written before the kind existed', async () => {
    const w = await jamOf({})
    expect(w.told()).toEqual(['Front lock: not locked'])
    expect(w.sends[0]?.notification.body).toContain('jammed')
  })

  it('that rule notifies only: its actions are for the kinds it lists', async () => {
    const w = await jamOf({})
    expect(w.sends).toHaveLength(1)
    expect(w.ruleActions).toEqual([])
  })

  it('a rule that lists the kind keeps its actions', async () => {
    const w = await jamOf({ hears: ['alarm-lock-failed'] })
    expect(w.sends).toHaveLength(1)
    expect(w.ruleActions.map((a) => a.deviceId)).toEqual([SIREN])
  })

  it('a rule that is only the siren of a break-in does not hear it, and the log says so', async () => {
    const w = await jamOf({ hears: ['alarm-triggered'] })
    expect(w.sends).toEqual([])
    expect(
      w.lines.filter((l) => l.msg.startsWith('nobody was told')).map((l) => l.tags['deviceId']),
    ).toEqual([FRONT])
  })

  it('reaches a rule scoped to the panel, and a cooldown the arm started does not eat it', async () => {
    const w = await jamOf({ scopedTo: [TEST_PANEL_ID], cooldownSec: 3_600 })
    expect(w.told()).toEqual(['Front lock: not locked'])
  })

  it('the same lock failing at the next arm is told again, whatever the cooldown', async () => {
    const w = await jamOf({ cooldownSec: 3_600 })
    await w.panel.disarm()
    await w.run(60)
    w.sends.splice(0)
    await w.panel.armWith('night')
    await w.run(1)
    await jams(w, FRONT)
    expect(w.told()).toContain('Front lock: not locked')
  })

  it('a rule template written for another kind does not replace the words', async () => {
    const w = await jamOf({ template: 'The alarm is armed' })
    expect(w.sends[0]?.notification.body).toContain('jammed')
  })

  it("an alarm rule that hears it does not set the alarm off with the alarm's own report", async () => {
    const w = await jamOf({ hears: ['alarm-lock-failed'], whileArmed: true })
    expect(w.told()).toEqual(['Front lock: not locked'])
    expect(w.panel.currentState()).toBe('armed_night')
  })

  it('two locks judged in the same instant are two messages', async () => {
    const w = await world()
    for (const id of [FRONT, BACK]) {
      w.state.set(id, { state: 'unlocked', contactOpen: null, changedAt: T0, operation: null })
    }
    await w.panel.armWith('night')
    await w.run(1)
    w.sends.splice(0)
    await w.run(50)
    expect([...w.told()].toSorted()).toEqual(['Back lock: not locked', 'Front lock: not locked'])
    // Each lock has its own slot: a shared one would let the first hold back the second.
    expect(w.sends.map((s) => s.notification.metadata?.['subject']).toSorted()).toEqual([
      `alarm:${TEST_PANEL_ID}:lock:${FRONT}`,
      `alarm:${TEST_PANEL_ID}:lock:${BACK}`,
    ])
  })

  it('two locks that fail together are two messages', async () => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(1)
    w.sends.splice(0)
    for (const word of ['locking', 'unlocked', 'jammed'] as const) {
      w.lock(FRONT, word)
      w.lock(BACK, word)
      await w.run(2)
    }
    expect([...w.told()].toSorted()).toEqual(['Back lock: not locked', 'Front lock: not locked'])
  })
})

describe('what a screen reads', () => {
  const locksOf = async (w: World) =>
    (await w.center.buildProvider().getAlarmConfig({})).live?.locks

  it('null while no command failed, then the reason and the time, across a restart', async () => {
    const w = await world()
    expect(await locksOf(w)).toEqual([
      { deviceId: FRONT, lastFailure: null },
      { deviceId: BACK, lastFailure: null },
    ])
    await w.panel.armWith('night')
    await w.run(1)
    await jams(w, FRONT)
    await w.panel.disarm()
    w.panel.stopCountdown()
    const again = await world({ config: w.config })
    const after = await locksOf(again)
    expect(after?.map((l) => [l.deviceId, l.lastFailure?.reason ?? null])).toEqual([
      [FRONT, 'jammed'],
      [BACK, null],
    ])
    const at = after?.[0]?.lastFailure?.at ?? 0
    expect(at).toBeGreaterThan(T0)
    expect(at).toBeLessThanOrEqual(Date.now())
    // The next command that works ends it.
    await again.panel.armWith('night')
    await again.run(1)
    again.lock(FRONT, 'locking')
    await again.run(1)
    again.lock(FRONT, 'locked')
    await again.run(15)
    expect((await locksOf(again))?.[0]).toEqual({ deviceId: FRONT, lastFailure: null })
  })

  it('a lock that reads locked has no failure any more: locked by hand, or found so at an arm', async () => {
    const w = await world()
    await w.panel.armWith('night')
    await w.run(1)
    await jams(w, FRONT)
    await jams(w, BACK)
    await w.panel.disarm()
    await w.run(60)
    expect((await locksOf(w))?.map((l) => l.lastFailure?.reason)).toEqual(['jammed', 'jammed'])
    w.lock(FRONT, 'locked')
    await w.run(1)
    expect((await locksOf(w))?.map((l) => l.lastFailure?.reason)).toEqual([undefined, 'jammed'])
    // This one was locked without an event: only the read of the arm sees it.
    w.state.set(BACK, {
      state: 'locked',
      contactOpen: null,
      changedAt: Date.now(),
      operation: null,
    })
    w.commands.splice(0)
    await w.panel.armWith('night')
    await w.run(1)
    expect(locksSent(w)).toEqual([])
    expect((await locksOf(w))?.map((l) => l.lastFailure)).toEqual([null, null])
  })

  it('a panel that does not keep locks yet says nothing, not "none"', async () => {
    const w = await world({ keeps: false })
    const config = await w.center.buildProvider().getAlarmConfig({})
    expect(config.live).toBeDefined()
    expect(config.live).not.toHaveProperty('locks')
  })
})

describe('the panel around the keeper', () => {
  it('a cover is secured as before, a lock only by the keeper', async () => {
    const shutter: NcAlarmOpenDevice = {
      deviceId: SHUTTER,
      name: 'Hall shutter',
      state: 'open',
      controllable: true,
      cap: 'cover',
    }
    const front: NcAlarmOpenDevice = {
      deviceId: FRONT,
      name: 'Front lock',
      state: 'unlocked',
      controllable: true,
      cap: 'lock-control',
    }
    const w = await world({ open: [shutter, front] })
    await w.panel.armWith('night')
    await w.run(1)
    expect(w.secured.map((d) => d.deviceId)).toEqual([SHUTTER])
    expect(locksSent(w).toSorted()).toEqual([FRONT, BACK])
  })

  it('a refused arm sends nothing', async () => {
    const w = await world({
      open: [
        {
          deviceId: WINDOW,
          name: 'Hall window',
          state: 'open',
          controllable: false,
          cap: 'contact',
        },
      ],
    })
    await w.panel.applySettings({
      blockingEdit: { mode: 'night', deviceId: WINDOW, blocking: true },
    })
    const outcome = await w.panel.armWith('night')
    await w.run(2)
    expect(outcome.outcome).toBe('refused')
    expect(locksSent(w)).toEqual([])
  })

  it('the interval is stored per mode and per lock, locks again, and stops with the disarm', async () => {
    const w = await world()
    await w.panel.applySettings({
      relockEveryEdit: { mode: 'night', deviceId: FRONT, minutes: 15 },
    })
    expect(w.panel.settings().relockEvery).toEqual([
      { mode: 'night', locks: [{ deviceId: FRONT, minutes: 15 }] },
    ])
    await w.panel.armWith('night')
    await w.run(1)
    for (const id of [FRONT, BACK]) w.lock(id, 'locking')
    await w.run(1)
    for (const id of [FRONT, BACK]) w.lock(id, 'locked')
    await w.run(16 * 60)
    // It reads locked: the interval leaves it alone.
    expect(locksSent(w)).toEqual([FRONT, BACK])
    // It reads unlocked, by a change nobody was told about: one full interval later.
    w.state.set(FRONT, {
      state: 'unlocked',
      contactOpen: null,
      changedAt: Date.now(),
      operation: null,
    })
    await w.run(31 * 60)
    expect(locksSent(w)).toEqual([FRONT, BACK, FRONT])
    await w.panel.disarm()
    await w.run(30 * 60)
    expect(locksSent(w)).toEqual([FRONT, BACK, FRONT])
  }, 60_000)

  it('a restart while armed keeps the door that still has to be locked', async () => {
    const first = await world()
    await first.panel.armWith('night')
    await first.run(1)
    for (const id of [FRONT, BACK]) first.lock(id, 'locked')
    await first.run(60)
    // It sets the alarm off, as it must; the lock waits until the panel is armed again.
    first.contact(FRONT, true)
    await first.run(1)
    first.panel.stopCountdown()
    const second = await world({ config: first.config })
    second.state.set(FRONT, {
      state: 'unlocked',
      contactOpen: true,
      changedAt: Date.now(),
      operation: null,
    })
    await second.run(70)
    expect(locksSent(second)).toEqual([])
    second.contact(FRONT, false)
    await second.run(12)
    expect(locksSent(second)).toEqual([FRONT])
  })
})

describe('an open door is an opening for the alarm, whatever the bolt says (planning#1702)', () => {
  const nightWithLockedFront = async (): Promise<World> => {
    const w = await world({ edge: 'raised', keeps: false })
    w.lock(FRONT, 'locked')
    await w.panel.armWith('night')
    await w.run(3)
    return w
  }
  const DOOR = { state: 'door-open', boltState: 'locked' }

  it('the door opens on a thrown bolt: a rule about openings sets it off', async () => {
    const w = await nightWithLockedFront()
    w.emitAt(FRONT, 'lock', DOOR, Date.now())
    await w.run(1)
    expect(w.panel.currentState()).toBe('triggered')
  })

  it.each([
    ['behind the open door: the alarm heard the door already', true, false],
    ['with the word of the lock: an opening like any other', false, true],
  ])('the bolt moves %s', async (_name, behindDoor, setsOff) => {
    const w = await nightWithLockedFront()
    const heard = vi.spyOn(w.panel, 'observeOpening')
    const at = Date.now()
    const event: SensorEvent = {
      id: 'moved',
      deviceId: FRONT,
      sourceDeviceId: FRONT,
      kind: 'lock',
      value: { state: 'unlocked', boltState: 'unlocked', lastChangedAt: at },
      timestamp: at,
    }
    w.center.onSensorEventPersisted(event, undefined, {
      bolt: true,
      ...(behindDoor ? { behindOpenDoor: true } : {}),
    })
    expect(heard).toHaveBeenCalledTimes(setsOff ? 1 : 0)
    await w.run(1)
    expect(w.panel.currentState()).toBe(setsOff ? 'triggered' : 'armed_night')
  })

  it('an Action edited on its own page counts from the next read of the rules', async () => {
    const stored: ActionEntry = {
      id: 'internal:evening',
      name: 'Evening',
      addonId: 'core-blocks',
      source: 'internal',
      readOnly: false,
      status: { isRunning: false, lastRunAt: null, lastError: null },
      steps: [{ kind: 'command', target: { kind: 'devices', ids: [SIREN] }, actionId: 'light.on' }],
    }
    let actions: readonly ActionEntry[] = [stored]
    const w = await world({ keeps: false, storedActions: () => actions })
    const caller = { userId: 'admin', isAdmin: true }
    await w.center.buildProvider().createRule({
      caller,
      rule: NcRuleInputSchema.parse({
        name: 'Front opens',
        delivery: 'device-event',
        conditions: { devices: [FRONT], sensorKinds: ['lock'], sensorTransition: 'raised' },
        targets: [{ targetId: 'tgt-phone' }],
        throttle: { cooldownSec: 0, scope: 'rule-device' },
        actions: { onTrigger: [stored.id] },
      }),
    })
    w.lock(FRONT, 'locked')
    await w.run(1)
    const pushedByDoor = async (): Promise<number> => {
      w.sends.splice(0)
      w.emitAt(FRONT, 'lock', DOOR, Date.now())
      await w.run(1)
      return w.sends.length
    }
    expect(await pushedByDoor()).toBe(0)

    actions = [
      {
        ...stored,
        steps: [
          {
            kind: 'command',
            target: { kind: 'devices', ids: [TEST_PANEL_ID] },
            actionId: 'alarm.trigger',
          },
        ],
      },
    ]
    expect(await pushedByDoor()).toBe(0)
    await w.run(DEFAULT_RULE_RELOAD_INTERVAL_MS / 1_000)
    expect(await pushedByDoor()).toBe(1)
  })
})

describe('covered devices that do not answer (D1311)', () => {
  const HOUR = 3_600_000
  const offline = { online: false, lastChangedAt: T0 - HOUR }
  const online = { online: true, lastChangedAt: T0 - 72 * HOUR }
  const unlocked = { state: 'unlocked', lastChangedAt: T0 - 2 * HOUR }
  const closed = { entryOpen: false, lastChangedAt: T0 - 2 * HOUR }

  const night = (): Promise<World> =>
    world({
      hears: ['alarm-armed', 'alarm-arm-refused'],
      slices: new Map([
        [FRONT, { 'lock-control': unlocked, 'device-status': offline }],
        [BACK, { 'lock-control': unlocked, 'device-status': online }],
        // Asleep for two hours, and online.
        [WINDOW, { contact: closed, 'device-status': online }],
        // Its provider never says whether it is there.
        [SHUTTER, { cover: { state: 'closed', lastChangedAt: 1 } }],
      ]),
    })

  it('arms, tells which one with its last state, and commands only the lock that answers', async () => {
    const w = await night()
    const outcome = await w.panel.armWith('night')
    await w.run(30)
    expect(outcome).toMatchObject({
      outcome: 'armed',
      notAnswering: [{ deviceId: FRONT, name: 'Front lock', state: 'unlocked' }],
    })
    expect(w.commands).toEqual([{ deviceId: BACK, cap: 'lock-control', method: 'lock' }])
    const said = w.sends
      .map((s) => s.notification.body ?? '')
      .filter((b) => b.includes('answering'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/^Not answering:\n• Front lock — last seen unlocked [^\n]*at [^\n]+\n/)
    expect(said[0]?.match(/ — /g)).toHaveLength(1)
  })

  it('says it in the log, once per device and with its id', async () => {
    const w = await night()
    await w.panel.armWith('night')
    await w.run(30)
    const lines = w.lines.filter((l) => l.msg.includes('device does not answer'))
    expect(lines.map((l) => l.tags['deviceId'])).toEqual([FRONT])
  })

  /** Its last word before the restart was "unlocked", and nobody heard it since. */
  const presumed = { online: true, lastChangedAt: T0 - 60_000, presumed: true }
  const armedBody = (w: World): string =>
    w.sends.map((s) => s.notification.body ?? '').find((b) => b.includes('answering')) ?? ''
  const timesNamed = (text: string, name: string): number => text.split(name).length - 1

  it('a flat battery and a restart: named, and no command at arm nor at any interval', async () => {
    const w = await world({
      hears: ['alarm-armed'],
      config: {
        exitDelaySec: 0,
        relockEvery: [{ mode: 'night', deviceId: FRONT, minutes: 15 }],
      },
      slices: new Map([
        [FRONT, { 'lock-control': unlocked, 'device-status': presumed }],
        [BACK, { 'lock-control': unlocked, 'device-status': online }],
      ]),
    })
    await w.panel.armWith('night')
    await w.run(46 * 60)
    expect(locksSent(w)).not.toContain(FRONT)
    expect(locksSent(w)).toContain(BACK)
    expect(armedBody(w)).toMatch(/^Not answering:\n• Front lock — last seen unlocked /)
  })

  it('each is named once: one the coverage sees offline, one not heard since the start', async () => {
    const w = await world({
      hears: ['alarm-armed'],
      offline: [FRONT],
      slices: new Map([
        [FRONT, { 'lock-control': unlocked, 'device-status': offline }],
        [BACK, { 'lock-control': unlocked, 'device-status': { ...online, unknown: true } }],
        [WINDOW, { contact: closed, 'device-status': online }],
        [SHUTTER, { cover: { state: 'closed', lastChangedAt: 1 } }],
      ]),
    })
    await w.panel.armWith('night')
    await w.run(5)
    const { entries } = await w.center
      .buildProvider()
      .getHistory({ caller: { userId: 'admin', isAdmin: true }, filter: { limit: 50 } })
    const past = entries
      .map((e) => e.subject.systemEvent?.body ?? '')
      .find((b) => b.includes('answering'))
    for (const text of [armedBody(w), past ?? '']) {
      expect(['Front lock', 'Back lock'].map((name) => timesNamed(text, name))).toEqual([1, 1])
      expect(text).not.toContain('Excluded')
      expect(text).toMatch(/Active:\n• Hall window\n• Hall shutter$/)
    }
    expect(w.told()[0]).toContain('2 active, 0 skipped')
  })

  it('one the person armed around stays there, and only there', async () => {
    const slices = new Map<number, Readonly<Record<string, unknown>>>([
      [FRONT, { 'lock-control': unlocked, 'device-status': offline }],
      [BACK, { 'lock-control': { ...unlocked, state: 'locked' }, 'device-status': online }],
      [WINDOW, { contact: { ...closed, entryOpen: true }, 'device-status': online }],
    ])
    const w = await world({ hears: ['alarm-armed'], slices })
    const refused = await w.panel.armWith('night')
    if (refused.outcome !== 'refused') throw new Error(`expected a refusal: ${refused.outcome}`)
    slices.set(WINDOW, { contact: { ...closed, entryOpen: true }, 'device-status': offline })
    const outcome = await w.panel.armAnyway(refused.refusalId)
    await w.run(5)
    expect(outcome).toMatchObject({ outcome: 'armed', notAnswering: [{ deviceId: FRONT }] })
    const text = armedBody(w)
    expect(timesNamed(text, 'Hall window')).toBe(1)
    expect(text).toMatch(/\nBypassed:\n• Hall window\n/)
  })

  it('one already shown open is still told once when the second read refuses again', async () => {
    const open = { contact: { ...closed, entryOpen: true } }
    const slices = new Map<number, Readonly<Record<string, unknown>>>([
      [WINDOW, { ...open, 'device-status': online }],
      [SHUTTER, { contact: closed }],
    ])
    const w = await world({ hears: ['alarm-arm-refused'], slices })
    const refused = await w.panel.armWith('night')
    if (refused.outcome !== 'refused') throw new Error(`expected a refusal: ${refused.outcome}`)
    slices.set(WINDOW, { ...open, 'device-status': offline })
    slices.set(SHUTTER, open)
    expect(await w.panel.armAnyway(refused.refusalId)).toMatchObject({ outcome: 'refused' })
    await w.run(5)
    const text = w.sends.at(-1)?.notification.body ?? ''
    expect(['Hall window', 'Hall shutter'].map((name) => timesNamed(text, name))).toEqual([1, 1])
  })
})
