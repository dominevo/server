/**
 * Which library a Homematic device listens to (planning#1718): the one the session runs now,
 * also when the CCU was away while the device was restored, or when a change of connection
 * replaced the library under a device that stayed. The session is the real registry and the real
 * manager; only the library is a stub.
 */
import { DeviceType } from '@dominevo/types'
import type { HmDevice, HmValue } from 'nodehomematic'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HmActuatorDevice } from '../devices/hm-actuator-device.js'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { hmActuatorFactsOf } from '../devices/hm-container-fold.js'
import { HmDiagnosticDevice } from '../devices/hm-diagnostic-device.js'
import { deriveHmEntitySpecs } from '../devices/hm-entity-spec.js'
import { HmEventEmitterDevice } from '../devices/hm-event-emitter-device.js'
import { HmSensorDevice } from '../devices/hm-sensor-device.js'
import { HmUpdateDevice } from '../devices/hm-update-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  type DeviceHarness,
  type FacadeHandle,
  INTEGRATION_ID,
  KEY_CHANNEL,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  valueEvent,
} from './hm-container-fold-harness.js'
import { hmDataPoint, hmDevice } from './hm-test-fixtures.js'
import { ccuComesBack, last, openSession } from './hm-session-harness.js'

const MAINTENANCE = `${ADDRESS}:0`
const MOTION_CHANNEL = `${ADDRESS}:5`

interface Values {
  readonly lock: HmValue
  readonly lowBattery: boolean
  readonly motion: boolean
  readonly firmware: string
}

const BEFORE: Values = { lock: 'LOCKED', lowBattery: false, motion: false, firmware: '1.0.0' }
const AFTER: Values = { lock: 'UNLOCKED', lowBattery: true, motion: true, firmware: '1.1.0' }

function hardware(values: Values): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HmIP-DLD',
    firmware: values.firmware,
    channels: [
      {
        address: MAINTENANCE,
        index: 0,
        type: 'MAINTENANCE',
        dataPoints: [
          hmDataPoint({ parameter: 'UNREACH', type: 'BOOL', value: false }),
          hmDataPoint({ parameter: 'LOW_BAT', type: 'BOOL', value: values.lowBattery }),
        ],
      },
      {
        address: KEY_CHANNEL,
        index: 1,
        type: 'KEY_TRANSCEIVER',
        dataPoints: [hmDataPoint({ parameter: 'PRESS_SHORT', type: 'ACTION', value: true })],
      },
      {
        address: ACTUATOR_CHANNEL,
        index: 3,
        type: 'DOOR_LOCK_STATE_TRANSMITTER',
        dataPoints: [hmDataPoint({ parameter: 'LOCK_STATE', type: 'ENUM', value: values.lock })],
      },
      {
        address: MOTION_CHANNEL,
        index: 5,
        type: 'MOTIONDETECTOR_TRANSCEIVER',
        dataPoints: [hmDataPoint({ parameter: 'MOTION', type: 'BOOL', value: values.motion })],
      },
    ],
  })
}

/** The library over the CCU as it is now. */
const library = {
  found: BEFORE,
  build: (values: Values): FacadeHandle =>
    makeFacade(hardware(values), kindFixture('lock').entities),
}

// ── the devices ─────────────────────────────────────────────────────────────

const BASE = { address: ADDRESS, integrationId: INTEGRATION_ID }

type Listening =
  | HmActuatorDevice
  | HmContainerDevice
  | HmDiagnosticDevice
  | HmEventEmitterDevice
  | HmSensorDevice
  | HmUpdateDevice

interface Built {
  readonly h: DeviceHarness
  readonly device: Listening
}

function lock(): Built {
  const config = { ...BASE, channel: ACTUATOR_CHANNEL, kind: 'lock' }
  const h = makeDeviceCtx({ id: 8, type: DeviceType.Lock, config })
  return { h, device: new HmActuatorDevice(h.ctx) }
}

function foldedLock(): Built {
  const { device, entities } = kindFixture('lock')
  const h = makeDeviceCtx({
    type: DeviceType.Lock,
    config: {
      ...BASE,
      system: 'homematic',
      actuators: hmActuatorFactsOf(deriveHmEntitySpecs(device, entities)),
    },
    fold: { type: DeviceType.Lock, primaryChildKey: `act-${ACTUATOR_CHANNEL}`, appliedAt: 1 },
  })
  return { h, device: new HmContainerDevice(h.ctx) }
}

function lowBattery(): Built {
  const config = {
    ...BASE,
    channel: MAINTENANCE,
    capabilities: ['binary'],
    sourceParams: ['LOW_BAT'],
  }
  const h = makeDeviceCtx({ id: 9, type: DeviceType.Sensor, config })
  return { h, device: new HmDiagnosticDevice(h.ctx) }
}

function motion(): Built {
  const config = { ...BASE, channel: MOTION_CHANNEL, capabilities: ['motion'] }
  const h = makeDeviceCtx({ id: 10, type: DeviceType.Sensor, config })
  return { h, device: new HmSensorDevice(h.ctx) }
}

function buttons(): Built {
  const h = makeDeviceCtx({ id: 11, type: DeviceType.EventEmitter, config: BASE })
  return { h, device: new HmEventEmitterDevice(h.ctx) }
}

function firmware(): Built {
  const h = makeDeviceCtx({ id: 12, type: DeviceType.Update, config: BASE })
  return { h, device: new HmUpdateDevice(h.ctx) }
}

const KINDS = [
  {
    name: 'lock child',
    build: lock,
    cap: 'lock-control',
    event: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNLOCKED'),
    before: { state: 'locked' },
    after: { state: 'unlocked' },
  },
  {
    name: 'folded lock',
    build: foldedLock,
    cap: 'lock-control',
    event: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNLOCKED'),
    before: { state: 'locked' },
    after: { state: 'unlocked' },
  },
  {
    name: 'low battery child',
    build: lowBattery,
    cap: 'binary',
    event: valueEvent(MAINTENANCE, 'LOW_BAT', true),
    before: { on: false },
    after: { on: true },
  },
  {
    name: 'motion child',
    build: motion,
    cap: 'motion',
    event: valueEvent(MOTION_CHANNEL, 'MOTION', true),
    before: { detected: false },
    after: { detected: true },
  },
] as const

const slice = (built: Built, cap: string): unknown => built.h.runtime().getCapState(cap)

async function start(build: () => Built): Promise<Built> {
  const built = build()
  await built.device.onActivate()
  return built
}

/** The listeners one library carries, by event. */
const listeners = (library: FacadeHandle): Record<string, number> =>
  Object.fromEntries(
    ['valueChanged', 'ready', 'connection', 'deviceUpdated'].map((name) => [
      name,
      library.listenerCount(name),
    ]),
  )

const NONE = { valueChanged: 0, ready: 0, connection: 0, deviceUpdated: 0 }
/** What the session itself listens to on a running library. */
const SESSION_ONLY = { ...NONE, valueChanged: 1, connection: 1 }

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  homematicFacades.clear()
  vi.useRealTimers()
})

describe.each(KINDS)('$name: the library it listens to', ({ build, cap, event, before, after }) => {
  it('normal start: one listener, and a value that changes arrives', async () => {
    const session = openSession(true, library)
    await session.connect('a')
    const built = await start(build)
    const attached = listeners(last(session))
    expect(slice(built, cap)).toMatchObject(before)
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    expect(listeners(last(session))).toEqual(attached)
    last(session).emit(event)
    expect(slice(built, cap)).toMatchObject(after)
  })

  it('restored while the CCU is away: it reads the values and hears the next change', async () => {
    const session = openSession(false, library)
    await session.connect('a')
    const built = await start(build)
    await ccuComesBack(session, BEFORE)
    expect(slice(built, cap)).toMatchObject(before)
    last(session).emit(event)
    expect(slice(built, cap)).toMatchObject(after)
  })

  it('the library arrives between the build and the activation', async () => {
    const session = openSession(false, library)
    await session.connect('a')
    const built = build()
    await ccuComesBack(session, BEFORE)
    await built.device.onActivate()
    expect(slice(built, cap)).toMatchObject(before)
    last(session).emit(event)
    expect(slice(built, cap)).toMatchObject(after)
  })

  it('kept across a change of connection: the new library is read at once and heard', async () => {
    const session = openSession(true, library)
    await session.connect('a')
    const built = await start(build)
    const [first] = session.libraries
    session.ccu.found = AFTER
    await session.connect('b')
    expect(session.libraries).toHaveLength(2)
    expect(slice(built, cap)).toMatchObject(after)
    expect(first?.listenerCount('valueChanged')).toBe(0)
    last(session).emit({ ...event, value: event.value === true ? false : 'LOCKED' })
    expect(slice(built, cap)).toMatchObject(before)
  })

  it('a change of connection that fails first: the retry is read and heard', async () => {
    const session = openSession(true, library)
    await session.connect('a')
    const built = await start(build)
    session.ccu.reachable = false
    await session.connect('b')
    await ccuComesBack(session, AFTER)
    expect(slice(built, cap)).toMatchObject(after)
  })

  it('several reconnects leave one set of listeners, on the last library only', async () => {
    const session = openSession(true, library)
    await session.connect('a')
    const built = await start(build)
    const attached = listeners(last(session))
    for (const host of ['b', 'c', 'd', 'e']) await session.connect(host)
    expect(listeners(last(session))).toEqual(attached)
    for (const old of session.libraries.slice(0, -1)) expect(listeners(old)).toEqual(NONE)
    await built.device.removeDevice()
    expect(listeners(last(session))).toEqual(SESSION_ONLY)
    await session.connect('f')
    expect(listeners(last(session))).toEqual(SESSION_ONLY)
  })

  it('a session that shut down is not heard any more', async () => {
    const session = openSession(true, library)
    await session.connect('a')
    const built = await start(build)
    await session.registry.shutdown()
    last(session).emit(event)
    expect(slice(built, cap)).toMatchObject(before)
  })
})

describe('buttons child: the library it listens to', () => {
  it('a press counts once after several reconnects, and a reconnect is no press', async () => {
    const session = openSession(false, library)
    await session.connect('a')
    const built = await start(buttons)
    await ccuComesBack(session, BEFORE)
    for (const host of ['b', 'c']) await session.connect(host)
    expect(slice(built, 'event-emitter')).toMatchObject({ eventCountSinceStart: 0 })
    last(session).emit(valueEvent(KEY_CHANNEL, 'PRESS_SHORT', true))
    expect(slice(built, 'event-emitter')).toMatchObject({ eventCountSinceStart: 1 })
  })
})

describe('firmware child: the library it listens to', () => {
  it('restored while the CCU is away: it reads the firmware when the CCU is back', async () => {
    const session = openSession(false, library)
    await session.connect('a')
    const built = await start(firmware)
    await ccuComesBack(session, BEFORE)
    expect(slice(built, 'update')).toMatchObject({ currentVersion: '1.0.0' })
    expect(listeners(last(session))).toMatchObject({ ready: 1, connection: 2 })
  })

  it('kept across a change of connection: it follows the new library, and leaves the old', async () => {
    const session = openSession(true, library)
    await session.connect('a')
    const built = await start(firmware)
    const attached = listeners(last(session))
    session.ccu.found = AFTER
    await session.connect('b')
    expect(slice(built, 'update')).toMatchObject({ currentVersion: '1.1.0' })
    expect(listeners(last(session))).toEqual(attached)
    expect(listeners(session.libraries[0] ?? last(session))).toEqual(NONE)
    await built.device.removeDevice()
    expect(listeners(last(session))).toEqual(SESSION_ONLY)
  })
})
