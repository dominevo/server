/**
 * What the library could not read again after a lost link (`valueUnread`) is never shown as fresh
 * (planning#1725): the state it told is not known, the numbers go, the faults stay.
 */
import { DeviceType } from '@dominevo/types'
import type { HmDevice, HmValue } from 'nodehomematic'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HmActuatorDevice } from '../devices/hm-actuator-device.js'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { HmDiagnosticDevice } from '../devices/hm-diagnostic-device.js'
import { HmSensorDevice } from '../devices/hm-sensor-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  INTEGRATION_ID,
  makeDeviceCtx,
  valueEvent,
} from './hm-container-fold-harness.js'
import {
  type Built,
  doorLock,
  expectConfirmed,
  expectNotKnown,
  foldedLock,
  join,
  lockChild,
  motionChild,
  motionDevice,
  point,
  RADIO,
  source,
  STATES,
  status,
} from './hm-interface-fixtures.js'
import { ccuComesBack, last, openSession } from './hm-session-harness.js'
import { hmDevice } from './hm-test-fixtures.js'

const MAINTENANCE = `${ADDRESS}:0`
const SENSOR = `${ADDRESS}:1`

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  homematicFacades.clear()
  vi.useRealTimers()
})

const slice = (built: Built, cap: string): unknown => built.h.runtime().getCapState(cap)

async function connected(found: readonly HmDevice[]) {
  const session = openSession(true, source(found))
  await session.connect('a')
  return session
}

describe.each(STATES)('$name: a value that could not be read again', (c) => {
  const { channel, parameter } = c.news

  it.each([true, false])('is not known (kept: %s), until the CCU tells it', async (kept) => {
    const session = await connected([c.before])
    const built = await join(session, c.build())
    expectConfirmed(built)
    last(session).unread(channel, parameter, kept)
    expectNotKnown(built)
    last(session).emit(c.news)
    expectConfirmed(built)
    expect(slice(built, c.cap)).toMatchObject({ [c.field]: c.now })
  })

  it('told before the interface is back: the device does not come back as confirmed', async () => {
    const session = await connected([c.before])
    const built = await join(session, c.build())
    session.tell(RADIO, 'RECONNECTING')
    last(session).unread(channel, parameter, true)
    session.tell(RADIO, 'CONNECTED')
    expectNotKnown(built)
    // The next time it is read: nothing is told about it.
    session.tell(RADIO, 'RECONNECTING')
    session.tell(RADIO, 'CONNECTED')
    expectConfirmed(built)
  })

  it('told while the library starts, for a device there before and one built later', async () => {
    const session = openSession(false, source([c.before]))
    await session.connect('a')
    const early = await join(session, c.build())
    session.ccu.whileStarting = (library) => library.unread(channel, parameter, true)
    await ccuComesBack(session, [c.before])
    expectNotKnown(early)
    expectNotKnown(await join(session, c.build()))
  })

  it('a device that appears later: not known until its value is read', async () => {
    const session = await connected([])
    const built = await join(session, c.build())
    last(session).announce('deviceAdded', c.before)
    expectConfirmed(built)
    last(session).unread(channel, parameter, true)
    expectNotKnown(built)
    last(session).remove(ADDRESS)
    last(session).announce('deviceAdded', c.before)
    expectConfirmed(built)
  })
})

it('another value of the device that could not be read does not put its state in doubt', async () => {
  const session = await connected([motionDevice(false)])
  const built = await join(session, motionChild())
  last(session).list([withMaintenance({ UNREACH: false, RSSI_DEVICE: -60 })])
  last(session).unread(MAINTENANCE, 'RSSI_DEVICE', true)
  expectConfirmed(built)
})

/** A motion detector whose maintenance channel carries these values. */
function withMaintenance(values: Record<string, HmValue>): HmDevice {
  const device = motionDevice(false)
  return {
    ...device,
    channels: device.channels.map((channel) =>
      channel.address !== MAINTENANCE
        ? channel
        : {
            ...channel,
            dataPoints: Object.entries(values).map(([parameter, value]) =>
              point(RADIO, MAINTENANCE, parameter, value),
            ),
          },
    ),
  }
}

function container(): Built {
  const h = makeDeviceCtx({
    type: DeviceType.Container,
    config: { address: ADDRESS, integrationId: INTEGRATION_ID, system: 'homematic' },
  })
  return { h, device: new HmContainerDevice(h.ctx) }
}

describe('the maintenance channel', () => {
  it.each([true, false])('reachability not read again (kept: %s): not confirmed', async (kept) => {
    const session = await connected([motionDevice(false)])
    const child = await join(session, motionChild())
    const box = await join(session, container())
    last(session).unread(MAINTENANCE, 'UNREACH', kept)
    expectNotKnown(child)
    expectNotKnown(box)
  })

  it('a device that was out of reach stays offline while nobody can say', async () => {
    const session = await connected([withMaintenance({ UNREACH: true })])
    const child = await join(session, motionChild())
    last(session).unread(MAINTENANCE, 'UNREACH', true)
    expect(child.device.online).toBe(false)
  })

  it.each(['SABOTAGE', 'ERROR_SABOTAGE'])('%s not read again: not confirmed', async (parameter) => {
    for (const kept of [true, false]) {
      const session = await connected([withMaintenance({ UNREACH: false, [parameter]: false })])
      const box = await join(session, container())
      expectConfirmed(box)
      last(session).unread(MAINTENANCE, parameter, kept)
      expectNotKnown(box)
      last(session).emit(valueEvent(MAINTENANCE, parameter, true))
      expectConfirmed(box)
      await session.registry.shutdown()
    }
  })

  it('a folded lock whose sabotage contact was not read again is not confirmed', async () => {
    const lock = doorLock('LOCKED')
    const sabotage = point(RADIO, MAINTENANCE, 'SABOTAGE', false)
    const session = await connected([
      {
        ...lock,
        channels: lock.channels.map((channel) =>
          channel.address === MAINTENANCE
            ? { ...channel, dataPoints: [...channel.dataPoints, sabotage] }
            : channel,
        ),
      },
    ])
    const built = await join(session, foldedLock())
    expectConfirmed(built)
    last(session).unread(MAINTENANCE, 'SABOTAGE', true)
    expectNotKnown(built)
  })

  it.each([true, false])('a fault that is no longer known stays (kept: %s)', async (kept) => {
    const session = await connected([withMaintenance({ UNREACH: false, ERROR_SABOTAGE: true })])
    const box = await join(session, container())
    last(session).unread(MAINTENANCE, 'ERROR_SABOTAGE', kept)
    expect(slice(box, 'error')).toMatchObject({ active: true, code: 'ERROR_SABOTAGE' })
    // Neither does the news of another flag clear it.
    last(session).emit(valueEvent(MAINTENANCE, 'UNREACH', true))
    last(session).emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expect(slice(box, 'error')).toMatchObject({ active: true, code: 'ERROR_SABOTAGE' })
    last(session).emit(valueEvent(MAINTENANCE, 'ERROR_SABOTAGE', false))
    expect(slice(box, 'error')).toMatchObject({ active: false })
  })
})

const NUMBERS = [
  ['temperature-sensor', 'ACTUAL_TEMPERATURE', 21.5, 'temperature', 21.5],
  ['humidity-sensor', 'HUMIDITY', 48, 'humidity', 48],
  ['ambient-light-sensor', 'ILLUMINATION', 300, 'illuminance', 300],
  ['power-meter', 'POWER', 60, 'power', 60],
  ['power-meter', 'ENERGY_COUNTER', 5_000, 'energy', 5],
  ['power-meter', 'VOLTAGE', 230, 'voltage', 230],
  ['power-meter', 'CURRENT', 500, 'current', 0.5],
] as const

function sensorDevice(parameter: string, value: HmValue): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HmIP-STHO',
    channels: [
      {
        address: SENSOR,
        index: 1,
        type: 'CLIMATE_TRANSCEIVER',
        dataPoints: [point(RADIO, SENSOR, parameter, value)],
      },
    ],
  })
}

function sensor(cap: string): Built {
  const h = makeDeviceCtx({
    type: DeviceType.Sensor,
    config: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: SENSOR,
      capabilities: [cap],
    },
  })
  return { h, device: new HmSensorDevice(h.ctx) }
}

describe.each(NUMBERS)('%s %s: an old number', (cap, parameter, raw, field, shown) => {
  it.each([true, false])('is gone once it could not be read (kept: %s)', async (kept) => {
    const session = await connected([sensorDevice(parameter, raw)])
    const built = await join(session, sensor(cap))
    expect(slice(built, cap)).toMatchObject({ [field]: shown })
    last(session).unread(SENSOR, parameter, kept)
    expect(Reflect.get(Object(slice(built, cap)), field) ?? null).toBeNull()
    session.tell(RADIO, 'CONNECTED')
    expect(Reflect.get(Object(slice(built, cap)), field) ?? null).toBeNull()
  })

  it('is gone when the next library has no value for it', async () => {
    const session = await connected([sensorDevice(parameter, raw)])
    const built = await join(session, sensor(cap))
    session.ccu.found = [sensorDevice(parameter, null)]
    await session.connect('b')
    expect(Reflect.get(Object(slice(built, cap)), field) ?? null).toBeNull()
  })

  it('a value never read makes up no reading', async () => {
    const session = await connected([sensorDevice(parameter, null)])
    expect(slice(await join(session, sensor(cap)), cap)).toBeUndefined()
  })
})

describe('a diagnostic number', () => {
  it.each([
    ['numeric-sensor', 'RSSI_DEVICE', 'dBm', 'value'],
    ['temperature-sensor', 'ACTUAL_TEMPERATURE', '°C', 'temperature'],
  ])('%s is gone once it could not be read', async (cap, parameter, unit, field) => {
    const session = await connected([withMaintenance({ UNREACH: false, [parameter]: -60 })])
    const h = makeDeviceCtx({
      type: DeviceType.Sensor,
      config: {
        address: ADDRESS,
        integrationId: INTEGRATION_ID,
        channel: MAINTENANCE,
        capabilities: [cap],
        sourceParams: [parameter],
        unit,
      },
    })
    const built = await join(session, { h, device: new HmDiagnosticDevice(h.ctx) })
    expect(slice(built, cap)).toMatchObject({ [field]: -60 })
    last(session).unread(MAINTENANCE, parameter)
    expect(slice(built, cap)).toMatchObject({ [field]: null })
  })
})

describe('the battery of a sensor', () => {
  const battery = (): Built => {
    const h = makeDeviceCtx({
      type: DeviceType.Sensor,
      config: {
        address: ADDRESS,
        integrationId: INTEGRATION_ID,
        channel: SENSOR,
        capabilities: ['motion', 'battery'],
      },
    })
    return { h, device: new HmSensorDevice(h.ctx) }
  }

  it.each([true, false])('level and voltage are unknown, not old (kept: %s)', async (kept) => {
    const session = await connected([
      withMaintenance({ UNREACH: false, LOW_BAT: false, OPERATING_VOLTAGE: 2.9 }),
    ])
    const built = await join(session, battery())
    expect(slice(built, 'battery')).toMatchObject({ level: 100, voltage: 2.9 })
    last(session).unread(MAINTENANCE, 'LOW_BAT', kept)
    expect(slice(built, 'battery')).toMatchObject({
      level: null,
      charging: 'unknown',
      voltage: 2.9,
    })
    last(session).unread(MAINTENANCE, 'OPERATING_VOLTAGE', kept)
    expect(slice(built, 'battery')).not.toHaveProperty('voltage')
    // The motion of the sensor itself is still known.
    expectConfirmed(built)
  })
})

describe('when the values are taken from the library again', () => {
  it('only once the interface is back: before that they are the old ones', async () => {
    const session = await connected([doorLock('LOCKED')])
    const built = await join(session, lockChild())
    last(session).list([doorLock('UNLOCKED')])
    for (const state of ['RECONNECTING', 'FAILED'] as const) {
      session.tell(RADIO, state)
      expect(slice(built, 'lock-control')).toMatchObject({ state: 'locked' })
    }
    session.tell(RADIO, 'CONNECTED')
    expect(slice(built, 'lock-control')).toMatchObject({ state: 'unlocked' })
  })

  it('a device that joins before the library has read anything takes them at the end', async () => {
    const session = openSession(true, source([doorLock('UNLOCKED')]))
    const joined: Built[] = []
    session.ccu.whileStarting = async (library) => {
      const listed = library.facade.devices()
      library.list([])
      joined.push(await join(session, lockChild()))
      library.list(listed)
    }
    await session.connect('a')
    const [built] = joined
    if (built === undefined) throw new Error('nothing joined')
    expect(slice(built, 'lock-control')).toMatchObject({ state: 'unlocked' })
    expectConfirmed(built)
  })
})

describe('an interface that is silent when the library starts', () => {
  it('takes only its own devices, which come as they are listed', async () => {
    const session = openSession(true, source([motionDevice(false)]))
    session.ccu.whileStarting = (library) =>
      library.tellConnection({ interfaceId: `central-${RADIO}`, state: 'FAILED' })
    await session.connect('a')
    const built = await join(session, motionChild())
    expect(status(built)).toMatchObject({ online: false })
    expect(homematicFacades.getSession(INTEGRATION_ID)?.getInfo().status).toBe('connected')
    session.tell(RADIO, 'CONNECTED')
    expectConfirmed(built)
  })
})

it('a cover whose travel could not be read is not logged as a value nobody understands', async () => {
  const cover = hmDevice({
    address: ADDRESS,
    type: 'HmIP-BROLL',
    channels: [
      {
        address: ACTUATOR_CHANNEL,
        index: 3,
        type: 'SHUTTER_VIRTUAL_RECEIVER',
        dataPoints: [
          point(RADIO, ACTUATOR_CHANNEL, 'LEVEL', 0.5),
          point(RADIO, ACTUATOR_CHANNEL, 'ACTIVITY_STATE', 'STABLE'),
        ],
      },
    ],
  })
  const session = await connected([cover])
  const h = makeDeviceCtx({
    type: DeviceType.Cover,
    config: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: ACTUATOR_CHANNEL,
      kind: 'cover',
    },
  })
  await join(session, { h, device: new HmActuatorDevice(h.ctx) })
  last(session).unread(ACTUATOR_CHANNEL, 'ACTIVITY_STATE')
  expect(h.warnings.filter((line) => line.message.includes('travel'))).toEqual([])
})
