/**
 * What change time a replayed CCU value gets.
 *
 * After a respawn the child replays the values the library has just read. Equal
 * to the last known one (the restored slice included) keeps its time: a lock
 * unlocked for hours is not an unlock that just happened. Different from it is a
 * change, now: an opening during the restart must reach the alarm. With nothing
 * known before it the time is unknown (`HM_SEEDED_CHANGED_AT`).
 */

import {
  type DeviceContext,
  DeviceType,
  type IDeviceRuntimeState,
  type LockControlStatus,
} from '@dominevo/types'
import type { HmDevice, HmValue, Homematic, ValueChangedEvent } from 'nodehomematic'
import { beforeEach, describe, expect, it } from 'vitest'
import { HmActuatorDevice } from '../devices/hm-actuator-device.js'
import { changeStamp, HM_SEEDED_CHANGED_AT } from '../devices/hm-change-stamp.js'
import { HmDiagnosticDevice } from '../devices/hm-diagnostic-device.js'
import { HmSensorDevice } from '../devices/hm-sensor-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'

const INTEGRATION_ID = 'hm_001'
const ADDRESS = '002A1BE9A3C4F1'
const CHANNEL = `${ADDRESS}:1`
const DEVICE_ID = 4201
const LIVE_TS = 1_790_000_000_000

type Handler = (payload: unknown) => void

/** The interface is back and its values were read again. */
const BACK = { interfaceId: 'central-HmIP-RF', state: 'CONNECTED' }

interface InfoRecord {
  readonly message: string
  readonly extras: unknown
}

interface Harness {
  readonly ctx: DeviceContext
  readonly lock: () => LockControlStatus | undefined
  readonly getCap: <T extends Record<string, unknown> = Record<string, unknown>>(
    capName: string,
  ) => Readonly<T> | undefined
  readonly infos: readonly InfoRecord[]
  /** Every value written to a cap slice, in order (`setCapState` calls). */
  readonly writes: (capName: string) => readonly unknown[]
}

/** Overrides for the one field every child schema disagrees about: the
 *  persisted config shape, plus the `DeviceType` the kernel would assign. */
interface CtxOverrides {
  readonly type?: DeviceType
  readonly persistedConfig?: Record<string, unknown>
  /** The persisted runtime-state blob the kernel hydrates at boot. */
  readonly initialRuntimeState?: Record<string, unknown>
}

function makeCtx(overrides: CtxOverrides = {}): Harness {
  let runtimeStateRef: IDeviceRuntimeState | null = null
  const written: { readonly cap: string; readonly value: unknown }[] = []
  const infos: InfoRecord[] = []
  const logger = {
    debug: () => undefined,
    info: (message: string, extras?: unknown) => {
      infos.push({ message, extras })
    },
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  const ctx = {
    id: DEVICE_ID,
    stableId: `hm:${INTEGRATION_ID}:${ADDRESS}-act-${CHANNEL}`,
    parentDeviceId: 4200,
    deviceMeta: {
      id: DEVICE_ID,
      stableId: `hm:${INTEGRATION_ID}:${ADDRESS}-act-${CHANNEL}`,
      addonId: 'provider-homematic',
      type: overrides.type ?? DeviceType.Lock,
      name: 'front door lock',
      location: null,
      disabled: false,
      parentDeviceId: 4200,
      metadata: null,
    },
    persistedConfig: overrides.persistedConfig ?? {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: CHANNEL,
      kind: 'lock',
    },
    initialRuntimeState: overrides.initialRuntimeState ?? {},
    eventBus: {
      emit: () => {},
      subscribe: () => () => {},
      getRecent: () => [],
    },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtimeStateRef = rs
      const original = rs.setCapState.bind(rs)
      rs.setCapState = (cap, value) => {
        written.push({ cap, value })
        return original(cap, value)
      }
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtimeStateRef) {
        runtimeStateRef.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger,
    api: {},
    // The kernel builds a full DeviceContext; the stub covers exactly what
    // HmActuatorDevice touches. Widened at this one documented boundary.
  } as unknown as DeviceContext
  return {
    ctx,
    lock: () => runtimeStateRef?.getCapState<LockControlStatus>('lock-control'),
    getCap: <T extends Record<string, unknown> = Record<string, unknown>>(capName: string) =>
      runtimeStateRef?.getCapState<T>(capName),
    infos,
    writes: (capName) => written.filter((w) => w.cap === capName).map((w) => w.value),
  }
}

interface FacadeHandle {
  readonly facade: Homematic
  /** Change the CCU's cached LOCK_STATE (what the next replay reads). */
  readonly setCached: (value: HmValue) => void
  readonly emitLive: (value: HmValue, ts: number) => void
  readonly reconnect: () => void
}

/** An HmIP-DLD as the library reports it: LOCK_STATE on channel :1. */
function makeFacade(initial: HmValue): FacadeHandle {
  let cached: HmValue = initial
  const handlers = new Map<string, Handler[]>()
  const fire = (name: string, payload: unknown): void => {
    for (const handler of handlers.get(name) ?? []) handler(payload)
  }
  const snapshot = (): HmDevice => {
    const device = {
      address: ADDRESS,
      type: 'HmIP-DLD',
      interfaceId: INTEGRATION_ID,
      channels: [
        {
          address: CHANNEL,
          index: 1,
          type: 'DOOR_LOCK_STATE_TRANSMITTER',
          dataPoints: [
            {
              id: `${INTEGRATION_ID}:${CHANNEL}:VALUES:LOCK_STATE`,
              parameter: 'LOCK_STATE',
              type: 'ENUM',
              value: cached,
              valueList: ['UNKNOWN', 'LOCKED', 'UNLOCKED'],
              readable: true,
              writable: false,
              hasEvents: true,
            },
          ],
        },
      ],
    }
    // The library's HmDevice carries far more than one channel's one
    // datapoint; the stub covers exactly what the child classes read off
    // it. Widened at this one documented boundary.
    return device as unknown as HmDevice
  }
  const stub = {
    on: (name: string, handler: Handler) => {
      const list = handlers.get(name) ?? []
      list.push(handler)
      handlers.set(name, list)
      return () => undefined
    },
    devices: () => [snapshot()],
    customEntities: () => [],
  }
  const event = (value: HmValue, ts: number): ValueChangedEvent => ({
    dpId: `${INTEGRATION_ID}:${CHANNEL}:VALUES:LOCK_STATE`,
    device: ADDRESS,
    channel: CHANNEL,
    parameter: 'LOCK_STATE',
    value,
    prevValue: null,
    ts,
  })
  return {
    // The stub implements only `on` / `devices` / `customEntities` —
    // exactly what `HmChildDevice` calls on a `Homematic` facade. Widened
    // at this one documented boundary.
    facade: stub as unknown as Homematic,
    setCached: (value) => {
      cached = value
    },
    emitLive: (value, ts) => {
      cached = value
      fire('valueChanged', event(value, ts))
    },
    reconnect: () => fire('connection', BACK),
  }
}

/** One datapoint a seed-replay facade offers on `CHANNEL`. */
interface SeedDatapointSpec {
  readonly channelType: string
  readonly parameter: string
  readonly dpType: string
  readonly value: HmValue
  readonly valueList?: readonly string[]
}

/**
 * A facade whose only job is to be seeded from: one device, one channel,
 * one datapoint, no `customEntities` (so every channel/parameter is
 * preferred-source by default — see `isPreferredSource`). Devices under
 * test call this through `seedCurrentValues()` at construction time.
 */
function makeSeedFacade(spec: SeedDatapointSpec): Homematic {
  return makeLinkFacade(spec).facade
}

interface LinkFacade {
  readonly facade: Homematic
  /** The link is back and the CCU says `value`: what changed is told, then `connection`. */
  readonly back: (value: HmValue, ts: number) => void
}

/** The same facade, over a link that can be lost and come back. */
function makeLinkFacade(spec: SeedDatapointSpec): LinkFacade {
  let current = spec.value
  const handlers = new Map<string, Handler[]>()
  const device = {
    address: ADDRESS,
    type: 'HmIP-GENERIC',
    interfaceId: INTEGRATION_ID,
    channels: [
      {
        address: CHANNEL,
        index: 1,
        type: spec.channelType,
        dataPoints: [
          {
            id: `${INTEGRATION_ID}:${CHANNEL}:VALUES:${spec.parameter}`,
            parameter: spec.parameter,
            type: spec.dpType,
            get value() {
              return current
            },
            valueList: spec.valueList,
            readable: true,
            writable: false,
            hasEvents: true,
          },
        ],
      },
    ],
    // The stub's dataPoints/channels shape is the library's; only the
    // fields the child classes actually read are populated. Widened at
    // this one documented boundary.
  } as unknown as HmDevice
  const stub = {
    on: (name: string, handler: Handler) => {
      handlers.set(name, [...(handlers.get(name) ?? []), handler])
      return () => undefined
    },
    devices: () => [device],
    customEntities: () => [],
    // Same documented boundary as `makeFacade`: the stub covers exactly
    // what `seedCurrentValues()` reads off a `Homematic` facade.
  } as unknown as Homematic
  return {
    facade: stub,
    back: (value, ts) => {
      const event: ValueChangedEvent = {
        dpId: `${INTEGRATION_ID}:${CHANNEL}:VALUES:${spec.parameter}`,
        device: ADDRESS,
        channel: CHANNEL,
        parameter: spec.parameter,
        value,
        prevValue: current,
        ts,
      }
      const changed = value !== current
      current = value
      if (changed) for (const handler of handlers.get('valueChanged') ?? []) handler(event)
      for (const handler of handlers.get('connection') ?? []) handler(BACK)
    },
  }
}

beforeEach(() => {
  homematicFacades.clear()
})

describe('changeStamp', () => {
  it('a live value is stamped with its event time', () => {
    expect(changeStamp('live', LIVE_TS, 0, false)).toBe(LIVE_TS)
  })

  it('a seed with nothing known before it has an unknown time, never the placeholder 0', () => {
    expect(changeStamp('seed', LIVE_TS, 0, true)).toBe(HM_SEEDED_CHANGED_AT)
    expect(changeStamp('seed', LIVE_TS, 0, false)).toBe(HM_SEEDED_CHANGED_AT)
    expect(changeStamp('seed', LIVE_TS, null, false)).toBe(HM_SEEDED_CHANGED_AT)
  })

  it('a seed that confirms a real reading keeps its stamp; one that differs changed now', () => {
    expect(changeStamp('seed', LIVE_TS, 1_000, true)).toBe(1_000)
    expect(changeStamp('seed', LIVE_TS, 1_000, false)).toBe(LIVE_TS)
    expect(changeStamp('seed', LIVE_TS, HM_SEEDED_CHANGED_AT, false)).toBe(LIVE_TS)
  })

  it('a live value equal to the known one is no change: the first event after a failed seed', () => {
    expect(changeStamp('live', LIVE_TS, 1_000, true)).toBe(1_000)
    expect(changeStamp('live', LIVE_TS, 0, true)).toBe(LIVE_TS)
  })
})

describe('HmActuatorDevice lock — seeded values are known, never fresh', () => {
  it('a respawn replaying an UNLOCKED lock yields a reading stamped as known-but-old', () => {
    const { facade } = makeFacade('UNLOCKED')
    homematicFacades.set(INTEGRATION_ID, facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)

    expect(h.lock()).toEqual({
      state: 'unlocked',
      lastChangedAt: HM_SEEDED_CHANGED_AT,
    })
  })

  it('a live event is stamped with its own time', () => {
    const f = makeFacade('LOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)

    f.emitLive('UNLOCKED', LIVE_TS)

    expect(h.lock()).toMatchObject({
      state: 'unlocked',
      lastChangedAt: LIVE_TS,
    })
  })

  it('a reconnect replay that confirms the state keeps the real stamp', () => {
    const f = makeFacade('LOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)
    f.emitLive('UNLOCKED', LIVE_TS)

    f.reconnect()

    expect(h.lock()).toMatchObject({
      state: 'unlocked',
      lastChangedAt: LIVE_TS,
    })
  })

  it('a reconnect replay that finds the state moved is a change, now', () => {
    const f = makeFacade('LOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)
    f.emitLive('LOCKED', LIVE_TS)

    f.setCached('UNLOCKED')
    const before = Date.now()
    f.reconnect()

    expect(h.lock()).toMatchObject({ state: 'unlocked' })
    expect(h.lock()?.lastChangedAt).toBeGreaterThanOrEqual(before)
  })

  it('an UNKNOWN LOCK_STATE publishes nothing (the slice stays a placeholder), and says so', () => {
    const { facade } = makeFacade('UNKNOWN')
    homematicFacades.set(INTEGRATION_ID, facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)

    expect(h.lock()).toBeUndefined()
    expect(h.infos).toHaveLength(1)
    expect(h.infos[0]?.extras).toMatchObject({
      tags: { deviceId: DEVICE_ID },
      meta: { keptPlaceholder: true, origin: 'seed' },
    })
  })

  it('an UNKNOWN LOCK_STATE over a real reading keeps state AND stamp', () => {
    const f = makeFacade('UNLOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)
    f.emitLive('LOCKED', LIVE_TS)

    f.emitLive('UNKNOWN', LIVE_TS + 60_000)

    expect(h.lock()).toMatchObject({ state: 'locked', lastChangedAt: LIVE_TS })
  })
})

interface SeedReplayCase {
  readonly name: string
  readonly type: DeviceType
  readonly persistedConfig: Record<string, unknown>
  readonly datapoint: SeedDatapointSpec
  readonly build: (ctx: DeviceContext) => void
  readonly capName: string
  readonly expected: unknown
}

const SEED_REPLAY_CASES: readonly SeedReplayCase[] = [
  {
    name: 'cover LEVEL=1.0 replays as open, stamped known-but-old',
    type: DeviceType.Cover,
    persistedConfig: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: CHANNEL,
      kind: 'cover',
    },
    datapoint: {
      channelType: 'SHUTTER_VIRTUAL_RECEIVER',
      parameter: 'LEVEL',
      dpType: 'FLOAT',
      value: 1.0,
    },
    build: (ctx) => {
      new HmActuatorDevice(ctx)
    },
    capName: 'cover',
    expected: {
      state: 'open',
      position: 100,
      tiltPosition: null,
      lastChangedAt: HM_SEEDED_CHANGED_AT,
    },
  },
  {
    name: 'motion MOTION=true replays as detected, stamped known-but-old',
    type: DeviceType.Sensor,
    persistedConfig: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: CHANNEL,
      capabilities: ['motion'],
    },
    datapoint: {
      channelType: 'MOTION_DETECTION_TRANSMITTER',
      parameter: 'MOTION',
      dpType: 'BOOL',
      value: true,
    },
    build: (ctx) => {
      new HmSensorDevice(ctx)
    },
    capName: 'motion',
    expected: {
      detected: true,
      lastDetectedAt: HM_SEEDED_CHANGED_AT,
      autoClearAfterMs: null,
    },
  },
  {
    name: 'switch STATE=true replays as on, stamped known-but-old',
    type: DeviceType.Switch,
    persistedConfig: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: CHANNEL,
      kind: 'switch',
    },
    datapoint: {
      channelType: 'SWITCH_CHANNEL',
      parameter: 'STATE',
      dpType: 'BOOL',
      value: true,
    },
    build: (ctx) => {
      new HmActuatorDevice(ctx)
    },
    capName: 'switch',
    expected: { on: true, lastChangedAt: HM_SEEDED_CHANGED_AT },
  },
  {
    name: 'diagnostic binary LOWBAT=true replays as on, stamped known-but-old',
    type: DeviceType.Sensor,
    persistedConfig: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: CHANNEL,
      capabilities: ['binary'],
      sourceParams: ['LOWBAT'],
    },
    datapoint: {
      channelType: 'MAINTENANCE',
      parameter: 'LOWBAT',
      dpType: 'BOOL',
      value: true,
    },
    build: (ctx) => {
      new HmDiagnosticDevice(ctx)
    },
    capName: 'binary',
    expected: { on: true, lastChangedAt: HM_SEEDED_CHANGED_AT },
  },
]

describe('seed replay reaches every child handler — known value, unknown change time', () => {
  it.each(SEED_REPLAY_CASES)('$name', ({
    type,
    persistedConfig,
    datapoint,
    build,
    capName,
    expected,
  }) => {
    homematicFacades.set(INTEGRATION_ID, makeSeedFacade(datapoint))
    const h = makeCtx({ type, persistedConfig })

    build(h.ctx)

    expect(h.getCap(capName)).toEqual(expected)
  })
})

describe('a value replayed over a restored slice', () => {
  const HOURS_AGO = LIVE_TS - 3_600_000
  const at = (kind: string): Record<string, unknown> => ({
    address: ADDRESS,
    integrationId: INTEGRATION_ID,
    channel: CHANNEL,
    kind,
  })
  const actuator = (ctx: DeviceContext): void => void new HmActuatorDevice(ctx)
  const bool = (channelType: string, parameter: string): Omit<SeedDatapointSpec, 'value'> => ({
    channelType,
    parameter,
    dpType: 'BOOL',
  })
  const cases = [
    {
      cap: 'lock-control',
      type: DeviceType.Lock,
      config: at('lock'),
      build: actuator,
      datapoint: { ...bool('DOOR_LOCK_STATE_TRANSMITTER', 'LOCK_STATE'), dpType: 'ENUM' },
      values: ['LOCKED', 'UNLOCKED'],
      levels: [{ state: 'locked' }, { state: 'unlocked' }],
      stamp: 'lastChangedAt',
    },
    {
      cap: 'cover',
      type: DeviceType.Cover,
      config: at('cover'),
      build: actuator,
      datapoint: { ...bool('SHUTTER_VIRTUAL_RECEIVER', 'LEVEL'), dpType: 'FLOAT' },
      values: [0, 1],
      levels: [
        { state: 'closed', position: 0, tiltPosition: null },
        { state: 'open', position: 100, tiltPosition: null },
      ],
      stamp: 'lastChangedAt',
    },
    {
      cap: 'switch',
      type: DeviceType.Switch,
      config: at('switch'),
      build: actuator,
      datapoint: bool('SWITCH_CHANNEL', 'STATE'),
      values: [false, true],
      levels: [{ on: false }, { on: true }],
      stamp: 'lastChangedAt',
    },
    {
      cap: 'binary',
      type: DeviceType.Sensor,
      config: { ...at(''), kind: undefined, capabilities: ['binary'], sourceParams: ['LOWBAT'] },
      build: (ctx: DeviceContext): void => void new HmDiagnosticDevice(ctx),
      datapoint: bool('MAINTENANCE', 'LOWBAT'),
      values: [false, true],
      levels: [{ on: false }, { on: true }],
      stamp: 'lastChangedAt',
    },
    {
      cap: 'motion',
      type: DeviceType.Sensor,
      config: { ...at(''), kind: undefined, capabilities: ['motion'] },
      build: (ctx: DeviceContext): void => void new HmSensorDevice(ctx),
      datapoint: bool('MOTION_DETECTION_TRANSMITTER', 'MOTION'),
      values: [false, true],
      levels: [
        { detected: false, autoClearAfterMs: null },
        { detected: true, autoClearAfterMs: null },
      ],
      stamp: 'lastDetectedAt',
    },
  ]

  function replayed(c: (typeof cases)[number], from: 0 | 1, stampedAt: number | null): unknown {
    homematicFacades.set(
      INTEGRATION_ID,
      makeSeedFacade({ ...c.datapoint, value: c.values[1] ?? null }),
    )
    const h = makeCtx({
      type: c.type,
      persistedConfig: c.config,
      initialRuntimeState: { [c.cap]: { ...c.levels[from], [c.stamp]: stampedAt } },
    })
    c.build(h.ctx)
    const slice = h.getCap(c.cap)
    expect(slice).toMatchObject(c.levels[1] ?? {})
    return slice?.[c.stamp]
  }

  it.each(cases)('$cap: the same level keeps its time', (c) => {
    expect(replayed(c, 1, HOURS_AGO)).toBe(HOURS_AGO)
  })

  it.each(cases)('$cap: another level, changed while nobody listened, is a change now', (c) => {
    const before = Date.now()
    expect(replayed(c, 0, HOURS_AGO)).toBeGreaterThanOrEqual(before)
  })

  it('motion restored at rest and never detected: a detection found by the replay is now', () => {
    const before = Date.now()
    const motion = cases.find((c) => c.cap === 'motion')
    if (motion === undefined) throw new Error('no motion case')
    expect(replayed(motion, 0, null)).toBeGreaterThanOrEqual(before)
  })
})

describe('HmSensorDevice motion — a stored rise survives a restart', () => {
  const MOTION_CONFIG = {
    address: ADDRESS,
    integrationId: INTEGRATION_ID,
    channel: CHANNEL,
    capabilities: ['motion'],
  }
  const STORED_RISE = LIVE_TS - 3_600_000
  const stored = {
    motion: {
      detected: true,
      lastDetectedAt: STORED_RISE,
      autoClearAfterMs: null,
    },
  }

  it('the constructor writes nothing over the hydrated slice, so the stored rise survives', () => {
    const h = makeCtx({
      type: DeviceType.Sensor,
      persistedConfig: MOTION_CONFIG,
      initialRuntimeState: stored,
    })
    new HmSensorDevice(h.ctx)
    expect(h.getCap('motion')).toEqual(stored.motion)
  })

  it('a replayed MOTION=false after the restart keeps the stored rise', () => {
    homematicFacades.set(
      INTEGRATION_ID,
      makeSeedFacade({
        channelType: 'MOTION_DETECTION_TRANSMITTER',
        parameter: 'MOTION',
        dpType: 'BOOL',
        value: false,
      }),
    )
    const h = makeCtx({
      type: DeviceType.Sensor,
      persistedConfig: MOTION_CONFIG,
      initialRuntimeState: stored,
    })
    new HmSensorDevice(h.ctx)
    expect(h.getCap('motion')).toEqual({
      detected: false,
      lastDetectedAt: STORED_RISE,
      autoClearAfterMs: null,
    })
  })

  it('nothing stored ⇒ no slice published, reads fall back to the cold constant', async () => {
    const h = makeCtx({
      type: DeviceType.Sensor,
      persistedConfig: MOTION_CONFIG,
    })
    new HmSensorDevice(h.ctx)
    expect(h.getCap('motion')).toBeUndefined()
  })
})

/**
 * planning#561: a constructor that wrote its COLD placeholder over the hydrated slice
 * made the device-transition recorder log `open→closed, 60→null` and then the reverse
 * when the CCU replayed the real value, at every boot.
 */
describe('a cold placeholder is never published', () => {
  const COVER_CONFIG = {
    address: ADDRESS,
    integrationId: INTEGRATION_ID,
    channel: CHANNEL,
    kind: 'cover',
  }
  const PERSISTED_COVER = {
    state: 'open',
    position: 60,
    tiltPosition: null,
    lastChangedAt: LIVE_TS,
  }

  it('a persisted cover slice is never replaced by closed/null before the CCU replay', () => {
    homematicFacades.set(
      INTEGRATION_ID,
      makeSeedFacade({
        channelType: 'SHUTTER_VIRTUAL_RECEIVER',
        parameter: 'LEVEL',
        dpType: 'FLOAT',
        value: 0.6,
      }),
    )
    const h = makeCtx({
      type: DeviceType.Cover,
      persistedConfig: COVER_CONFIG,
      initialRuntimeState: { cover: PERSISTED_COVER },
    })
    new HmActuatorDevice(h.ctx)

    expect(h.writes('cover')).not.toContainEqual(
      expect.objectContaining({ state: 'closed', position: null }),
    )
    expect(h.getCap('cover')).toMatchObject({ state: 'open', position: 60 })
  })

  it('a climate device publishes nothing before the first CCU value', () => {
    const h = makeCtx({
      type: DeviceType.Climate,
      persistedConfig: { ...COVER_CONFIG, kind: 'climate' },
    })
    new HmActuatorDevice(h.ctx)
    expect(h.getCap('climate-control')).toBeUndefined()
  })

  it('a switch publishes nothing before the first CCU value', () => {
    const h = makeCtx({
      type: DeviceType.Switch,
      persistedConfig: { ...COVER_CONFIG, kind: 'switch' },
    })
    new HmActuatorDevice(h.ctx)
    expect(h.getCap('switch')).toBeUndefined()
  })
})

/**
 * The library (0.11.1) reads every value again after a lost link: one that changed is told as a
 * `valueChanged` with the time of that reading, and `connection` follows, on which the feed
 * replays what the data points hold.
 */
describe('values read again after a lost link (planning#1706)', () => {
  const HOURS_AGO = LIVE_TS - 3_600_000
  const base = { address: ADDRESS, integrationId: INTEGRATION_ID, channel: CHANNEL }
  const cases = [
    {
      cap: 'lock-control',
      type: DeviceType.Lock,
      config: { ...base, kind: 'lock' },
      build: (ctx: DeviceContext): void => void new HmActuatorDevice(ctx),
      datapoint: {
        channelType: 'DOOR_LOCK_STATE_TRANSMITTER',
        parameter: 'LOCK_STATE',
        dpType: 'ENUM',
      },
      before: { value: 'LOCKED', level: { state: 'locked' } },
      after: { value: 'UNLOCKED', level: { state: 'unlocked' } },
    },
    {
      cap: 'binary',
      type: DeviceType.Sensor,
      config: { ...base, capabilities: ['binary'], sourceParams: ['LOWBAT'] },
      build: (ctx: DeviceContext): void => void new HmDiagnosticDevice(ctx),
      datapoint: { channelType: 'MAINTENANCE', parameter: 'LOWBAT', dpType: 'BOOL' },
      before: { value: false, level: { on: false } },
      after: { value: true, level: { on: true } },
    },
  ]

  function linked(c: (typeof cases)[number]) {
    const link = makeLinkFacade({ ...c.datapoint, value: c.before.value })
    homematicFacades.set(INTEGRATION_ID, link.facade)
    const h = makeCtx({
      type: c.type,
      persistedConfig: c.config,
      initialRuntimeState: { [c.cap]: { ...c.before.level, lastChangedAt: HOURS_AGO } },
    })
    c.build(h.ctx)
    return { h, link }
  }

  it.each(cases)('$cap: changed while the link was down is one change, now', (c) => {
    const { h, link } = linked(c)
    link.back(c.after.value, LIVE_TS)
    link.back(c.after.value, LIVE_TS + 60_000)
    expect(h.getCap(c.cap)).toMatchObject({ ...c.after.level, lastChangedAt: LIVE_TS })
    const stamps = h.writes(c.cap).map((slice) => Reflect.get(Object(slice), 'lastChangedAt'))
    expect([...new Set(stamps)]).toEqual([HOURS_AGO, LIVE_TS])
  })

  it.each(cases)('$cap: the same value keeps its time', (c) => {
    const { h, link } = linked(c)
    link.back(c.before.value, LIVE_TS)
    expect(h.getCap(c.cap)).toMatchObject({ ...c.before.level, lastChangedAt: HOURS_AGO })
  })

  it('a lock opened meanwhile is an unlock by nobody the lock names', () => {
    const [lock] = cases
    if (lock === undefined) throw new Error('no lock case')
    const { h, link } = linked(lock)
    link.back('UNLOCKED', LIVE_TS)
    expect(h.lock()?.lastOperation).toEqual({ operation: 'unlock', at: LIVE_TS, principal: null })
  })
})

describe('HmActuatorDevice lock - lastOperation (planning#1234)', () => {
  // The HmIP-DLD reports no datapoint that names who operated it (LOCK_STATE,
  // LOCK_TARGET_LEVEL and ACTIVITY_STATE only), so the operation is recorded and
  // the principal is null - never invented.
  it('a live change records the operation with no principal', () => {
    const f = makeFacade('LOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)

    f.emitLive('UNLOCKED', LIVE_TS)

    expect(h.lock()).toEqual({
      state: 'unlocked',
      lastChangedAt: LIVE_TS,
      lastOperation: { operation: 'unlock', at: LIVE_TS, principal: null },
    })
  })

  it('a respawn replay is no operation (its change time is unknown)', () => {
    const { facade } = makeFacade('UNLOCKED')
    homematicFacades.set(INTEGRATION_ID, facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)

    expect(h.lock()).not.toHaveProperty('lastOperation')
  })

  it('a reconnect replay keeps the operation the slice already holds', () => {
    const f = makeFacade('LOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)
    f.emitLive('UNLOCKED', LIVE_TS)

    f.reconnect()

    expect(h.lock()).toMatchObject({
      lastOperation: { operation: 'unlock', at: LIVE_TS, principal: null },
    })
  })

  it('a live repeat of the state is not a new operation', () => {
    const f = makeFacade('LOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)
    f.emitLive('UNLOCKED', LIVE_TS)
    f.emitLive('UNLOCKED', LIVE_TS + 5_000)

    expect(h.lock()).toMatchObject({ lastOperation: { at: LIVE_TS } })
  })

  it('a restored slice with no lastOperation (an old one) gains it on the next live change', () => {
    const f = makeFacade('LOCKED')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx({
      initialRuntimeState: {
        'lock-control': { state: 'locked', lastChangedAt: 1_000 },
      },
    })
    new HmActuatorDevice(h.ctx)

    f.emitLive('UNLOCKED', LIVE_TS)

    expect(h.lock()).toMatchObject({
      lastOperation: { operation: 'unlock', at: LIVE_TS, principal: null },
    })
  })

  it('a live value with nothing read before it is a reading, not an operation', () => {
    const f = makeFacade('UNKNOWN')
    homematicFacades.set(INTEGRATION_ID, f.facade)
    const h = makeCtx()
    new HmActuatorDevice(h.ctx)

    f.emitLive('LOCKED', LIVE_TS)

    expect(h.lock()).toEqual({ state: 'locked', lastChangedAt: LIVE_TS })
  })
})
