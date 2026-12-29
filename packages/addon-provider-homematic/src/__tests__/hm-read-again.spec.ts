/**
 * What a device shows of a value that is read again (planning#1725): the same position is no
 * movement, an activity nobody can tell is none, and a device the CCU no longer lists is offline.
 */
import { DeviceType } from '@dominevo/types'
import type { HmCustomEntity, HmDevice, HmValue, ValueChangedEvent } from 'nodehomematic'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HmActuatorDevice } from '../devices/hm-actuator-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  INTEGRATION_ID,
  makeDeviceCtx,
  makeFacade,
  valueEvent,
} from './hm-container-fold-harness.js'
import {
  batteryDevice,
  type Built,
  doorLock,
  expectConfirmed,
  foldedLock,
  GROUPS,
  join,
  lockChild,
  point,
  RADIO,
  source,
  status,
} from './hm-interface-fixtures.js'
import { last, openSession } from './hm-session-harness.js'
import { hmClimateEntity, hmDevice } from './hm-test-fixtures.js'

const MOVED_AT = 5_000
const READ_AT = 9_000
const FLOOR_RELAY = `${ADDRESS}:8`

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  homematicFacades.clear()
  vi.useRealTimers()
})

function actuator(kind: 'cover' | 'climate' | 'switch', type: DeviceType): Built {
  const h = makeDeviceCtx({
    type,
    config: { address: ADDRESS, integrationId: INTEGRATION_ID, channel: ACTUATOR_CHANNEL, kind },
  })
  return { h, device: new HmActuatorDevice(h.ctx) }
}

async function connected(found: readonly HmDevice[]) {
  const session = openSession(true, source(found))
  await session.connect('a')
  return session
}

const at = (parameter: string, value: HmValue, ts: number): ValueChangedEvent => ({
  ...valueEvent(ACTUATOR_CHANNEL, parameter, value),
  ts,
})

function cover(level: HmValue, activity: HmValue): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HmIP-BROLL',
    channels: [
      {
        address: ACTUATOR_CHANNEL,
        index: 3,
        type: 'SHUTTER_VIRTUAL_RECEIVER',
        dataPoints: [
          point(RADIO, ACTUATOR_CHANNEL, 'LEVEL', level),
          point(RADIO, ACTUATOR_CHANNEL, 'ACTIVITY_STATE', activity),
        ],
      },
    ],
  })
}

const coverSlice = ({ h }: Built): unknown => h.runtime().getCapState('cover')

/** A cover that opened half way at {@link MOVED_AT}. */
async function openCover() {
  const session = await connected([cover(0, 'STABLE')])
  const built = await join(session, actuator('cover', DeviceType.Cover))
  last(session).emit(at('LEVEL', 0.5, MOVED_AT))
  const open = { state: 'open', position: 50, tiltPosition: null, lastChangedAt: MOVED_AT }
  expect(coverSlice(built)).toEqual(open)
  return { session, built, open }
}

describe('an open cover read again at the same position did not open now', () => {
  it('after a lost link', async () => {
    const { session, built, open } = await openCover()
    session.tell(RADIO, 'RECONNECTING')
    last(session).unread(ACTUATOR_CHANNEL, 'LEVEL')
    last(session).unread(ACTUATOR_CHANNEL, 'ACTIVITY_STATE')
    session.tell(RADIO, 'CONNECTED')
    last(session).emit(at('LEVEL', 0.5, READ_AT))
    last(session).emit(at('ACTIVITY_STATE', 'STABLE', READ_AT))
    expect(coverSlice(built)).toEqual(open)
    expectConfirmed(built)
  })

  it('from the next library, which read nothing at its start', async () => {
    const { session, built, open } = await openCover()
    session.ccu.found = [cover(null, null)]
    await session.connect('b')
    last(session).emit(at('ACTIVITY_STATE', 'STABLE', READ_AT))
    last(session).emit(at('LEVEL', 0.5, READ_AT))
    expect(coverSlice(built)).toEqual(open)
  })

  it('from an interface that was silent at the start', async () => {
    const { session, built, open } = await openCover()
    session.ccu.found = []
    session.ccu.whileStarting = (library) =>
      library.tellConnection({ interfaceId: `central-${RADIO}`, state: 'FAILED' })
    await session.connect('b')
    last(session).announce('deviceAdded', cover(null, null))
    last(session).emit(at('LEVEL', 0.5, READ_AT))
    last(session).emit(at('ACTIVITY_STATE', 'STABLE', READ_AT))
    session.tell(RADIO, 'CONNECTED')
    expect(coverSlice(built)).toEqual(open)
    expectConfirmed(built)
  })

  it('another position is a movement', async () => {
    const { session, built } = await openCover()
    last(session).emit(at('LEVEL', 0.6, READ_AT))
    expect(coverSlice(built)).toMatchObject({ position: 60, lastChangedAt: READ_AT })
  })
})

describe('a cover lost while it moved', () => {
  it.each([
    ['DOWN', 'closing', 0, 'closed'],
    ['UP', 'opening', 0.5, 'open'],
  ])('%s: shows no movement once the activity is unread', async (activity, moving, level, rest) => {
    for (const kept of [true, false]) {
      const session = await connected([cover(0.2, 'STABLE')])
      const built = await join(session, actuator('cover', DeviceType.Cover))
      last(session).emit(at('ACTIVITY_STATE', activity, MOVED_AT))
      expect(coverSlice(built)).toMatchObject({ state: moving })
      last(session).emit(at('LEVEL', level, MOVED_AT))
      last(session).unread(ACTUATOR_CHANNEL, 'ACTIVITY_STATE', kept)
      session.tell(RADIO, 'CONNECTED')
      // When it stopped is not known: the time stays the one of the movement.
      expect(coverSlice(built)).toMatchObject({ state: rest, lastChangedAt: MOVED_AT })
      last(session).emit(at('ACTIVITY_STATE', activity, READ_AT))
      expect(coverSlice(built)).toMatchObject({ state: moving, lastChangedAt: READ_AT })
      await session.registry.shutdown()
    }
  })

  it('the next library, which has not read the activity, dates no stop', async () => {
    vi.setSystemTime(READ_AT)
    const session = await connected([cover(0.5, 'STABLE')])
    const built = await join(session, actuator('cover', DeviceType.Cover))
    last(session).emit(at('ACTIVITY_STATE', 'DOWN', MOVED_AT))
    session.ccu.found = [cover(0.5, null)]
    await session.connect('b')
    expect(coverSlice(built)).toMatchObject({ state: 'open', lastChangedAt: MOVED_AT })
  })
})

describe('a cover lost while it moved, its position unread too', () => {
  it.each([
    ['position first', ['LEVEL', 'ACTIVITY_STATE']],
    ['activity first', ['ACTIVITY_STATE', 'LEVEL']],
  ])('does not rest at the old position (%s)', async (_order, lost) => {
    const session = await connected([cover(0, 'STABLE')])
    const built = await join(session, actuator('cover', DeviceType.Cover))
    last(session).emit(at('ACTIVITY_STATE', 'UP', MOVED_AT))
    for (const parameter of lost) last(session).unread(ACTUATOR_CHANNEL, parameter)
    session.tell(RADIO, 'CONNECTED')
    expect(coverSlice(built)).toMatchObject({ state: 'stopped', lastChangedAt: MOVED_AT })
    // It rests, but still nobody says where.
    last(session).emit(at('ACTIVITY_STATE', 'STABLE', READ_AT))
    expect(coverSlice(built)).toMatchObject({ state: 'stopped', lastChangedAt: MOVED_AT })
    last(session).emit(at('LEVEL', 1, READ_AT))
    expect(coverSlice(built)).toMatchObject({ state: 'open', position: 100 })
  })

  it('nor when only the activity is read again', async () => {
    const session = await connected([cover(0, 'STABLE')])
    const built = await join(session, actuator('cover', DeviceType.Cover))
    last(session).emit(at('ACTIVITY_STATE', 'UP', MOVED_AT))
    last(session).unread(ACTUATOR_CHANNEL, 'LEVEL')
    last(session).emit(at('ACTIVITY_STATE', 'STABLE', READ_AT))
    expect(coverSlice(built)).toMatchObject({ state: 'stopped', lastChangedAt: READ_AT })
  })
})

describe('the heat demand of a thermostat', () => {
  const thermostat = (channel: string, parameter: string, demand: HmValue, target: number) =>
    hmDevice({
      address: ADDRESS,
      type: 'HmIP-BWTH',
      channels: [
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'HEATING_CLIMATECONTROL_TRANSCEIVER',
          dataPoints: [
            point(RADIO, ACTUATOR_CHANNEL, 'SET_POINT_TEMPERATURE', target),
            point(RADIO, ACTUATOR_CHANNEL, 'SET_POINT_MODE', 1),
            ...(channel === ACTUATOR_CHANNEL ? [point(RADIO, channel, parameter, demand)] : []),
          ],
        },
        ...(channel === ACTUATOR_CHANNEL
          ? []
          : [
              {
                address: channel,
                index: 8,
                type: 'CLIMATECONTROL_FLOOR_DIRECT_TRANSMITTER',
                dataPoints: [point(RADIO, channel, parameter, demand)],
              },
            ]),
      ],
    })
  const action = ({ h }: Built): unknown => h.runtime().getCapState('climate-control')?.['action']

  describe.each([
    ['radiator valve', ACTUATOR_CHANNEL, 'LEVEL', 0.4],
    ['floor relay', FLOOR_RELAY, 'STATE', true],
  ] as const)('%s', (_name, channel, parameter, demand) => {
    it.each([true, false])('is not known once it is unread (kept: %s)', async (kept) => {
      const session = await connected([thermostat(channel, parameter, demand, 21)])
      const built = await join(session, actuator('climate', DeviceType.Climate))
      expect(action(built)).toBe('heating')
      last(session).unread(channel, parameter, kept)
      expect(action(built)).toBeNull()
      // The setpoint is still known.
      expectConfirmed(built)
      last(session).emit(valueEvent(channel, parameter, demand))
      expect(action(built)).toBe('heating')
    })

    it('stays off while it is switched off', async () => {
      const session = await connected([thermostat(channel, parameter, demand, 4.5)])
      const built = await join(session, actuator('climate', DeviceType.Climate))
      expect(action(built)).toBe('off')
      last(session).unread(channel, parameter)
      expect(action(built)).toBe('off')
    })
  })
})

describe.each([
  ['child', lockChild],
  ['folded device', foldedLock],
])('a lock the CCU removes (%s)', (_name, build) => {
  it('is offline at once, and answers again when it is added and read', async () => {
    const session = await connected([
      doorLock('LOCKED'),
      batteryDevice('OTHER0000000001', RADIO, false),
    ])
    const built = await join(session, build())
    expectConfirmed(built)
    last(session).remove(ADDRESS)
    expect(status(built)).toMatchObject({ online: false })
    last(session).announce('deviceAdded', doorLock('LOCKED'))
    expectConfirmed(built)
  })
})

describe('a device swapped in the CCU, whose first value came before it was listed', () => {
  const relay = (on: boolean): HmDevice =>
    hmDevice({
      address: ADDRESS,
      type: 'HmIP-PS',
      channels: [
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'SWITCH_VIRTUAL_RECEIVER',
          dataPoints: [point(RADIO, ACTUATOR_CHANNEL, 'STATE', on)],
        },
      ],
    })
  const opened = { state: 'open', position: 50, lastChangedAt: READ_AT }

  it.each([
    {
      name: 'cover',
      build: () => actuator('cover', DeviceType.Cover),
      cap: 'cover',
      before: cover(0, 'STABLE'),
      after: cover(0.5, 'STABLE'),
      told: opened,
    },
    {
      name: 'lock',
      build: lockChild,
      cap: 'lock-control',
      before: doorLock('LOCKED'),
      after: doorLock('UNLOCKED'),
      told: { state: 'unlocked', lastChangedAt: READ_AT },
    },
    {
      name: 'folded lock',
      build: foldedLock,
      cap: 'lock-control',
      before: doorLock('LOCKED'),
      after: doorLock('UNLOCKED'),
      told: { state: 'unlocked', lastChangedAt: READ_AT },
    },
    {
      name: 'switch',
      build: () => actuator('switch', DeviceType.Switch),
      cap: 'switch',
      before: relay(false),
      after: relay(true),
      told: { on: true },
    },
  ])('$name: shows what the library starts with', async ({ build, cap, before, after, told }) => {
    vi.setSystemTime(MOVED_AT)
    const session = await connected([before, batteryDevice('OTHER0000000001', RADIO, false)])
    const built = await join(session, build())
    const slice = (): unknown => built.h.runtime().getCapState(cap)
    expect(slice()).not.toMatchObject(told)
    last(session).remove(ADDRESS)
    vi.setSystemTime(READ_AT)
    last(session).announce('deviceAdded', after)
    expect(slice()).toMatchObject(told)
    expectConfirmed(built)
  })
})

describe('what a session forgets', () => {
  it('a value kept unread by the last library is not in doubt in the next', async () => {
    const session = await connected([doorLock('LOCKED')])
    const built = await join(session, lockChild())
    last(session).unread(ACTUATOR_CHANNEL, 'LOCK_STATE', true)
    await session.connect('b')
    expectConfirmed(built)
    session.tell(GROUPS, 'CONNECTED')
    expectConfirmed(built)
  })

  it('the channels of a device that is added again are those of the new one', async () => {
    const sensorChannel = `${ADDRESS}:2`
    const entity = hmClimateEntity({ device: ADDRESS, channel: ACTUATOR_CHANNEL })
    let entities: readonly HmCustomEntity[] = [entity]
    const device = hmDevice({
      address: ADDRESS,
      type: 'HmIP-WTH-2',
      channels: [
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'HEATING_CLIMATECONTROL_TRANSCEIVER',
          dataPoints: [point(RADIO, ACTUATOR_CHANNEL, 'SET_POINT_TEMPERATURE', 21)],
        },
        {
          address: sensorChannel,
          index: 2,
          type: 'CLIMATE_TRANSCEIVER',
          dataPoints: [point(RADIO, sensorChannel, 'ACTUAL_TEMPERATURE', null)],
        },
      ],
    })
    const session = openSession(true, {
      found: device,
      build: (found) => {
        const library = makeFacade(found, entities)
        vi.spyOn(library.facade, 'customEntities').mockImplementation(() => [...entities])
        return library
      },
    })
    await session.connect('a')
    const built = await join(session, actuator('climate', DeviceType.Climate))
    const measured = (): unknown =>
      built.h.runtime().getCapState('climate-control')?.['currentTemp']
    const news = valueEvent(sensorChannel, 'ACTUAL_TEMPERATURE', 20)
    last(session).emit(news)
    expect(measured()).toBeNull()
    entities = [Object.assign({ ...entity }, { channels: [ACTUATOR_CHANNEL, sensorChannel] })]
    last(session).remove(ADDRESS)
    last(session).announce('deviceAdded', device)
    last(session).emit(news)
    expect(measured()).toBe(20)
  })
})
