/**
 * Whether a Homematic device answers: the CCU is connected AND the CCU can reach the device
 * (planning#1709, planning#1717). The container, a folded device and every child follow the same
 * answer: at start, on a push, and when the CCU comes back.
 */
import { DeviceType } from '@dominevo/types'
import type { HmDevice } from 'nodehomematic'
import { afterEach, describe, expect, it } from 'vitest'
import { HmActuatorDevice } from '../devices/hm-actuator-device.js'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { hmActuatorFactsOf } from '../devices/hm-container-fold.js'
import { HmDiagnosticDevice } from '../devices/hm-diagnostic-device.js'
import { deriveHmEntitySpecs } from '../devices/hm-entity-spec.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { setIntegrationDevicesOnline } from '../homematic-integration-offline.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  type DeviceHarness,
  type FacadeHandle,
  INTEGRATION_ID,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  setSessionStatus,
  valueEvent,
} from './hm-container-fold-harness.js'
import { hmDataPoint, hmDevice } from './hm-test-fixtures.js'

const MAINTENANCE = `${ADDRESS}:0`
const DOOR_CHANNEL = `${ADDRESS}:1`

type Flags = Readonly<Record<string, boolean | null>>

/** One radio device: a lock and its door contact, on two channels. */
function lockWithDoor(flags: Flags): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HmIP-DLD',
    channels: [
      {
        address: MAINTENANCE,
        index: 0,
        type: 'MAINTENANCE',
        dataPoints: Object.entries(flags).map(([parameter, value]) =>
          hmDataPoint({ parameter, type: 'BOOL', value }),
        ),
      },
      {
        address: DOOR_CHANNEL,
        index: 1,
        type: 'SHUTTER_CONTACT',
        dataPoints: [hmDataPoint({ parameter: 'STATE', type: 'BOOL', value: true })],
      },
      {
        address: ACTUATOR_CHANNEL,
        index: 3,
        type: 'DOOR_LOCK_STATE_TRANSMITTER',
        dataPoints: [hmDataPoint({ parameter: 'LOCK_STATE', type: 'ENUM', value: 'LOCKED' })],
      },
    ],
  })
}

function publish(flags: Flags = { UNREACH: false }): FacadeHandle {
  const handle = makeFacade(lockWithDoor(flags), kindFixture('lock').entities)
  homematicFacades.set(INTEGRATION_ID, handle.facade)
  return handle
}

interface Built {
  readonly h: DeviceHarness
  readonly device: HmContainerDevice | HmActuatorDevice | HmDiagnosticDevice
}

const BASE = { address: ADDRESS, integrationId: INTEGRATION_ID }

function lock(): Built {
  const config = { ...BASE, channel: ACTUATOR_CHANNEL, kind: 'lock' }
  const h = makeDeviceCtx({ id: 8, type: DeviceType.Lock, config })
  return { h, device: new HmActuatorDevice(h.ctx) }
}

function door(): Built {
  const config = {
    ...BASE,
    channel: DOOR_CHANNEL,
    capabilities: ['binary'],
    sourceParams: ['STATE'],
  }
  const h = makeDeviceCtx({ id: 9, type: DeviceType.Sensor, config })
  return { h, device: new HmDiagnosticDevice(h.ctx) }
}

function container(): Built {
  const config = { ...BASE, system: 'homematic' }
  const h = makeDeviceCtx({ id: 7, type: DeviceType.Container, config })
  return { h, device: new HmContainerDevice(h.ctx) }
}

function foldedLock(): Built {
  const fixture = kindFixture('lock')
  const h = makeDeviceCtx({
    id: 7,
    type: DeviceType.Lock,
    config: {
      ...BASE,
      system: 'homematic',
      actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
    },
    fold: { type: DeviceType.Lock, primaryChildKey: `act-${ACTUATOR_CHANNEL}`, appliedAt: 1 },
  })
  return { h, device: new HmContainerDevice(h.ctx) }
}

const KINDS = [
  ['container', container],
  ['folded lock', foldedLock],
  ['lock child', lock],
  ['door child', door],
] as const

const status = ({ h }: Built): unknown => h.runtime().getCapState('device-status')
const sweep = (devices: readonly Built[], online = true): number =>
  setIntegrationDevicesOnline(
    devices.map((built) => built.device),
    INTEGRATION_ID,
    online,
  )

/** The CCU goes or comes back, in the order the session tells it. */
function link(devices: readonly Built[], connected: boolean): void {
  setSessionStatus(connected ? 'connected' : 'disconnected')
  sweep(devices, connected)
  homematicFacades.emitSnapshot(INTEGRATION_ID)
}

async function start(build: () => Built): Promise<Built> {
  const built = build()
  await built.device.onActivate()
  return built
}

afterEach(() => homematicFacades.clear())

describe.each(KINDS)('%s: at start', (_name, build) => {
  it('is confirmed when the CCU is connected and reaches it', async () => {
    setSessionStatus('connected')
    publish()
    const built = await start(build)
    expect(status(built)).toMatchObject({ online: true })
    expect(status(built)).not.toHaveProperty('unknown')
  })

  it('is offline when the CCU cannot reach it', async () => {
    setSessionStatus('connected')
    publish({ UNREACH: true })
    const built = await start(build)
    expect(status(built)).toMatchObject({ online: false })
    expect(status(built)).not.toHaveProperty('unknown')
  })

  it('stays unknown until the flag is read, and then takes its word', async () => {
    setSessionStatus('connected')
    const handle = publish({ UNREACH: null })
    const built = await start(build)
    link([built], true)
    expect(status(built)).toMatchObject({ online: true, unknown: true })
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expect(status(built)).toMatchObject({ online: true })
    expect(status(built)).not.toHaveProperty('unknown')
  })

  it('stays unknown while the CCU is not connected', async () => {
    setSessionStatus('connecting')
    publish()
    expect(status(await start(build))).toMatchObject({ online: true, unknown: true })
  })

  it('is confirmed by the connection when the device has no such flag', async () => {
    setSessionStatus('connected')
    publish({ STICKY_UNREACH: true })
    const built = await start(build)
    expect(status(built)).toMatchObject({ online: true })
    expect(status(built)).not.toHaveProperty('unknown')
  })
})

describe.each(KINDS)('%s: live', (_name, build) => {
  it('follows UNREACH both ways, and never STICKY_UNREACH', async () => {
    setSessionStatus('connected')
    const handle = publish()
    const { device } = await start(build)
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', true))
    expect(device.online).toBe(false)
    handle.emit(valueEvent(MAINTENANCE, 'STICKY_UNREACH', true))
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expect(device.online).toBe(true)
    handle.emit(valueEvent(MAINTENANCE, 'STICKY_UNREACH', false))
    handle.emit(valueEvent(MAINTENANCE, 'STICKY_UNREACH', true))
    expect(device.online).toBe(true)
  })

  it('a CCU that comes back does not bring back a device it cannot reach', async () => {
    setSessionStatus('connected')
    const handle = publish()
    const built = await start(build)
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', true))
    link([built], false)
    link([built], true)
    expect(built.device.online).toBe(false)
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expect(built.device.online).toBe(true)
  })

  it('a push while the CCU is away does not bring it back; the reconnect does', async () => {
    setSessionStatus('connected')
    const handle = publish({ UNREACH: true })
    const built = await start(build)
    link([built], false)
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expect(built.device.online).toBe(false)
    link([built], true)
    expect(built.device.online).toBe(true)
  })

  it('a session that reported an error still hears a push', async () => {
    setSessionStatus('connected')
    const handle = publish({ UNREACH: true })
    const { device } = await start(build)
    setSessionStatus('error')
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expect(device.online).toBe(true)
  })

  it('listens on the library that replaced the first one, and on none once removed', async () => {
    setSessionStatus('connected')
    const first = publish()
    const built = await start(build)
    const second = publish()
    link([built], true)
    first.emit(valueEvent(MAINTENANCE, 'UNREACH', true))
    expect(built.device.online).toBe(true)
    second.emit(valueEvent(MAINTENANCE, 'UNREACH', true))
    expect(built.device.online).toBe(false)
    await built.device.removeDevice()
    for (const name of ['valueChanged', 'deviceAdded']) expect(second.listenerCount(name)).toBe(0)
  })
})

/** Presumed online: what the hub shows as not answering over a stored offline. */
function expectPresumed(built: Built): void {
  expect(status(built)).toMatchObject({ online: true, unknown: true })
}

function expectConfirmed(built: Built): void {
  expect(status(built)).toMatchObject({ online: true })
  expect(status(built)).not.toHaveProperty('unknown')
}

describe.each(KINDS)('%s: a flag that was not read confirms nothing', (_name, build) => {
  it('coming from out of reach, on a library that replaced the first one', async () => {
    setSessionStatus('connected')
    publish({ UNREACH: true })
    const built = await start(build)
    expect(built.device.online).toBe(false)
    const second = publish({ UNREACH: null })
    link([built], true)
    expectPresumed(built)
    second.emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expectConfirmed(built)
  })

  it('coming from a CCU that was away', async () => {
    setSessionStatus('connected')
    publish()
    const built = await start(build)
    link([built], false)
    publish({ UNREACH: null })
    link([built], true)
    expectPresumed(built)
  })

  it('an online confirmed by the library before is not vouched for by the next', async () => {
    setSessionStatus('connected')
    publish()
    const built = await start(build)
    expectConfirmed(built)
    publish({ UNREACH: null })
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    expectPresumed(built)
  })

  it('restored before the library is up', async () => {
    const built = await start(build)
    const handle = publish({ UNREACH: null })
    link([built], true)
    expectPresumed(built)
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', true))
    expect(status(built)).toMatchObject({ online: false })
  })
})

describe.each(KINDS)('%s: a device the library lists late', (_name, build) => {
  it.each(['deviceAdded', 'deviceUpdated'] as const)('is read again on %s', async (event) => {
    setSessionStatus('connected')
    const handle = publish()
    handle.list([hmDevice({ address: 'OTHER01', type: 'HmIP-BSM', channels: [] })])
    const built = await start(build)
    expect(built.device.online).toBe(false)
    handle.announce(event, lockWithDoor({ UNREACH: null }))
    expectPresumed(built)
    handle.announce(event, lockWithDoor({ UNREACH: false }))
    expectConfirmed(built)
  })

  it('an empty list knows nothing about it, which is not offline', async () => {
    setSessionStatus('connected')
    const handle = publish()
    const built = await start(build)
    link([built], false)
    handle.list([])
    link([built], true)
    expectPresumed(built)
  })

  it('waits for the reconnect when the CCU is away', async () => {
    setSessionStatus('connected')
    const handle = publish()
    const built = await start(build)
    link([built], false)
    handle.announce('deviceUpdated', lockWithDoor({ UNREACH: false }))
    expect(built.device.online).toBe(false)
  })
})

describe('one device, several children', () => {
  it('the lock and the door go and come back together; what they last told stays', async () => {
    setSessionStatus('connected')
    const handle = publish()
    const all = [await start(container), await start(lock), await start(door)] as const
    const told = (): unknown[] => [
      all[1].h.runtime().getCapState('lock-control'),
      all[2].h.runtime().getCapState('binary'),
    ]
    const before = told()
    expect(before).toMatchObject([{ state: 'locked' }, { on: true }])
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', true))
    expect(all.map((built) => built.device.online)).toEqual([false, false, false])
    expect(told()).toEqual(before)
    handle.emit(valueEvent(MAINTENANCE, 'UNREACH', false))
    expect(all.map((built) => built.device.online)).toEqual([true, true, true])
    expect(told()).toEqual(before)
  })

  it('another device going out of reach changes nothing', async () => {
    setSessionStatus('connected')
    const handle = publish()
    const { device } = await start(lock)
    handle.emit({ ...valueEvent('OTHER01:0', 'UNREACH', true), device: 'OTHER01' })
    expect(device.online).toBe(true)
  })

  it('a confirmation is not counted as a change', () => {
    const built = lock()
    setSessionStatus('connected')
    publish()
    expect(sweep([built])).toBe(0)
    expect(status(built)).not.toHaveProperty('unknown')
  })
})
