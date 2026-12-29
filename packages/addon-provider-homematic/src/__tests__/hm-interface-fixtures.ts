/** Devices whose data points name their CCU interface, and the children the specs judge. */
import { DeviceType } from '@dominevo/types'
import type { HmDevice, HmValue } from 'nodehomematic'
import { expect } from 'vitest'
import { HmActuatorDevice } from '../devices/hm-actuator-device.js'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { hmActuatorFactsOf } from '../devices/hm-container-fold.js'
import { HmDiagnosticDevice } from '../devices/hm-diagnostic-device.js'
import { deriveHmEntitySpecs } from '../devices/hm-entity-spec.js'
import { HmSensorDevice } from '../devices/hm-sensor-device.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  type DeviceHarness,
  type FacadeHandle,
  INTEGRATION_ID,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  valueEvent,
} from './hm-container-fold-harness.js'
import { CENTRAL, type Session } from './hm-session-harness.js'
import { hmDataPoint, hmDevice } from './hm-test-fixtures.js'

export const RADIO = 'HmIP-RF'
export const WIRED = 'BidCos-Wired'
export const GROUPS = 'VirtualDevices'

/** A data point as the library names it: the interface first, all lowercase. */
export function point(where: string | null, channel: string, parameter: string, value: HmValue) {
  const base = hmDataPoint({ parameter, type: 'BOOL', value })
  if (where === null) return base
  return { ...base, id: `${CENTRAL}-${where}:${channel}:values:${parameter}`.toLowerCase() }
}

/** A battery device, all of it on one interface (`null`: its ids name none). */
export function batteryDevice(
  address: string,
  where: string | null,
  low: boolean | null,
  unreachable = false,
): HmDevice {
  return hmDevice({
    address,
    type: 'HmIP-SMI',
    channels: [
      {
        address: `${address}:0`,
        index: 0,
        type: 'MAINTENANCE',
        dataPoints: [
          point(where, `${address}:0`, 'UNREACH', unreachable),
          point(where, `${address}:0`, 'LOW_BAT', low),
        ],
      },
    ],
  })
}

/** A motion detector of the radio interface. */
export function motionDevice(value: HmValue): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HmIP-SMI',
    channels: [
      {
        address: `${ADDRESS}:0`,
        index: 0,
        type: 'MAINTENANCE',
        dataPoints: [point(RADIO, `${ADDRESS}:0`, 'UNREACH', false)],
      },
      {
        address: `${ADDRESS}:1`,
        index: 1,
        type: 'MOTIONDETECTOR_TRANSCEIVER',
        dataPoints: [point(RADIO, `${ADDRESS}:1`, 'MOTION', value)],
      },
    ],
  })
}

/** The classic lock: its state is a boolean `STATE`, false when locked. */
export function classicLock(value: HmValue): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HM-Sec-Key',
    channels: [
      {
        address: ACTUATOR_CHANNEL,
        index: 3,
        type: 'KEYMATIC',
        dataPoints: [point(RADIO, ACTUATOR_CHANNEL, 'STATE', value)],
      },
    ],
  })
}

export function doorLock(value: HmValue): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HmIP-DLD',
    channels: [
      {
        address: `${ADDRESS}:0`,
        index: 0,
        type: 'MAINTENANCE',
        dataPoints: [point(RADIO, `${ADDRESS}:0`, 'UNREACH', false)],
      },
      {
        address: ACTUATOR_CHANNEL,
        index: 3,
        type: 'DOOR_LOCK_STATE_TRANSMITTER',
        dataPoints: [point(RADIO, ACTUATOR_CHANNEL, 'LOCK_STATE', value)],
      },
    ],
  })
}

/** A library that lists these devices. */
export function listing(devices: readonly HmDevice[]): FacadeHandle {
  const { device, entities } = kindFixture('lock')
  const handle = makeFacade(device, entities)
  handle.list(devices)
  return handle
}

export const source = (found: readonly HmDevice[]) => ({ found, build: listing })

export type Judged = HmActuatorDevice | HmContainerDevice | HmDiagnosticDevice | HmSensorDevice

export interface Built {
  readonly h: DeviceHarness
  readonly device: Judged
}

/** The "battery low" child of a battery device. */
export function batteryChild(address: string, id = 9): Built {
  const h = makeDeviceCtx({
    id,
    type: DeviceType.Sensor,
    config: {
      address,
      integrationId: INTEGRATION_ID,
      channel: `${address}:0`,
      capabilities: ['binary'],
      sourceParams: ['LOW_BAT'],
    },
  })
  return { h, device: new HmDiagnosticDevice(h.ctx) }
}

export function motionChild(): Built {
  const h = makeDeviceCtx({
    id: 10,
    type: DeviceType.Sensor,
    config: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: `${ADDRESS}:1`,
      capabilities: ['motion'],
    },
  })
  return { h, device: new HmSensorDevice(h.ctx) }
}

export function lockChild(): Built {
  const h = makeDeviceCtx({
    id: 8,
    type: DeviceType.Lock,
    config: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: ACTUATOR_CHANNEL,
      kind: 'lock',
    },
  })
  return { h, device: new HmActuatorDevice(h.ctx) }
}

export function foldedLock(): Built {
  const { device, entities } = kindFixture('lock')
  const h = makeDeviceCtx({
    type: DeviceType.Lock,
    config: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      system: 'homematic',
      actuators: hmActuatorFactsOf(deriveHmEntitySpecs(device, entities)),
    },
    fold: { type: DeviceType.Lock, primaryChildKey: `act-${ACTUATOR_CHANNEL}`, appliedAt: 1 },
  })
  return { h, device: new HmContainerDevice(h.ctx) }
}

export async function join<T>(session: Session<T>, built: Built): Promise<Built> {
  session.devices.push(built.device)
  await built.device.onActivate()
  return built
}

export const status = ({ h }: Built): unknown => h.runtime().getCapState('device-status')

export function expectConfirmed(built: Built): void {
  expect(status(built)).toMatchObject({ online: true })
  expect(status(built)).not.toHaveProperty('unknown')
}

export function expectNotKnown(built: Built): void {
  expect(status(built)).toMatchObject({ online: true, unknown: true })
}

/** Every state the device showed while it vouched for itself, from now on. */
export function shownAsFresh(built: Built, cap: string, field: string): unknown[] {
  const shown: unknown[] = []
  const runtime = built.h.runtime()
  runtime.subscribe(() => {
    const answers = runtime.getCapState('device-status')
    if (answers?.online !== true || answers.unknown === true) return
    shown.push(Reflect.get(runtime.getCapState(cap) ?? {}, field))
  })
  return shown
}

/** Every state a wrong "still so" would be dangerous for, before and after it changed unseen. */
export const STATES = [
  {
    name: 'lock child',
    build: lockChild,
    cap: 'lock-control',
    field: 'state',
    old: 'locked',
    now: 'unlocked',
    before: doorLock('LOCKED'),
    after: doorLock('UNLOCKED'),
    unread: doorLock(null),
    news: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNLOCKED'),
    lost: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNKNOWN'),
  },
  {
    name: 'folded lock',
    build: foldedLock,
    cap: 'lock-control',
    field: 'state',
    old: 'locked',
    now: 'unlocked',
    before: doorLock('LOCKED'),
    after: doorLock('UNLOCKED'),
    unread: doorLock(null),
    news: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNLOCKED'),
    lost: valueEvent(ACTUATOR_CHANNEL, 'LOCK_STATE', 'UNKNOWN'),
  },
  {
    name: 'low battery',
    build: () => batteryChild(ADDRESS),
    cap: 'binary',
    field: 'on',
    old: false,
    now: true,
    before: batteryDevice(ADDRESS, RADIO, false),
    after: batteryDevice(ADDRESS, RADIO, true),
    unread: batteryDevice(ADDRESS, RADIO, null),
    news: valueEvent(`${ADDRESS}:0`, 'LOW_BAT', true),
    lost: valueEvent(`${ADDRESS}:0`, 'LOW_BAT', null),
  },
  {
    name: 'motion',
    build: motionChild,
    cap: 'motion',
    field: 'detected',
    old: false,
    now: true,
    before: motionDevice(false),
    after: motionDevice(true),
    unread: motionDevice(null),
    news: valueEvent(`${ADDRESS}:1`, 'MOTION', true),
    lost: valueEvent(`${ADDRESS}:1`, 'MOTION', null),
  },
  {
    name: 'classic lock',
    build: lockChild,
    cap: 'lock-control',
    field: 'state',
    old: 'locked',
    now: 'unlocked',
    before: classicLock(false),
    after: classicLock(true),
    unread: classicLock(null),
    news: valueEvent(ACTUATOR_CHANNEL, 'STATE', true),
    lost: valueEvent(ACTUATOR_CHANNEL, 'STATE', null),
  },
] as const
