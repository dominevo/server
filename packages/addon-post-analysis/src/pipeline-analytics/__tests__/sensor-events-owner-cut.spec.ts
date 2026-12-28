/**
 * Whose past the presence rows of a camera are (planning#1317, D1250): a phone linked to a camera
 * writes its presence there, and a new owner of the phone must not read where the former one was.
 */
import type { CapCaller, SensorEvent } from '@dominevo/types'
import { makeDeviceStateChangedEvent } from '../../__tests__/support/events.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  bootSensorWiring,
  flushSensorWiring,
  SENSOR_WIRING_CAMERA_ID as CAMERA,
  type SensorWiringBooted,
} from './sensor-wiring-harness.js'

const PHONE = 700
const WATCH = 701
const DOOR = 702
const MINUTE = 60_000

const OWNER: CapCaller = { userId: 'new-owner', isAdmin: false }
const ADMIN: CapCaller = { userId: 'admin', isAdmin: true }

let booted: SensorWiringBooted
let changedAt: number

async function emit(
  deviceId: number,
  cap: string,
  slice: Readonly<Record<string, unknown>>,
  at: number,
): Promise<void> {
  booted.bus.bus.emit(makeDeviceStateChangedEvent(deviceId, cap, { ...slice, lastChangedAt: at }))
  await flushSensorWiring()
}

const read = (caller?: CapCaller): Promise<readonly SensorEvent[]> =>
  booted.addon.getSensorEvents({
    deviceId: CAMERA,
    ...(caller !== undefined ? { caller } : {}),
  })

const placesOf = (rows: readonly SensorEvent[], deviceId: number): readonly unknown[] =>
  rows.filter((r) => r.sourceDeviceId === deviceId).map((r) => r.value?.['state'])

beforeEach(async () => {
  booted = await bootSensorWiring({
    links: [
      [
        CAMERA,
        [
          { deviceId: PHONE, name: 'Phone' },
          { deviceId: WATCH, name: 'Watch' },
          { deviceId: DOOR, name: 'Door' },
        ],
      ],
    ],
  })
  const now = Date.now()
  changedAt = now - 5 * MINUTE
  for (const id of [PHONE, WATCH]) {
    await emit(id, 'presence', { state: 'not_home' }, now - 20 * MINUTE)
    await emit(id, 'presence', { state: 'Old house' }, now - 10 * MINUTE)
    await emit(id, 'presence', { state: 'New house' }, now - MINUTE)
  }
  await emit(DOOR, 'contact', { entryOpen: false }, now - 20 * MINUTE)
  await emit(DOOR, 'contact', { entryOpen: true }, now - 10 * MINUTE)
  booted.deviceManager.setDeviceRow(PHONE, {
    ownerUserId: 'new-owner',
    ownerSince: changedAt,
    parentDeviceId: null,
  })
})

afterEach(async () => {
  await booted.addon.shutdown()
})

describe('getSensorEvents after a change of owner', () => {
  it('gives the new owner only the places from the change on', async () => {
    const rows = await read(OWNER)
    expect(placesOf(rows, PHONE)).toEqual(['New house'])
  })

  it('cuts nothing else: a phone that never changed owner, another kind of sensor', async () => {
    const rows = await read(OWNER)
    expect(placesOf(rows, WATCH)).toEqual(['New house', 'Old house', 'not_home'])
    expect(rows.filter((r) => r.sourceDeviceId === DOOR)).toHaveLength(1)
  })

  it('hides a place nobody can date from the new owner, not from an administrator', async () => {
    await emit(PHONE, 'presence', { state: 'Some house' }, 1)
    expect(placesOf(await read(ADMIN), PHONE)).toContain('Some house')
    expect(placesOf(await read(OWNER), PHONE)).toEqual(['New house'])
  })

  it.each([
    ['an administrator', ADMIN],
    ['an addon, which has no caller', undefined],
  ])('gives %s all of it', async (_who, caller) => {
    expect(placesOf(await read(caller), PHONE)).toEqual(['New house', 'Old house', 'not_home'])
  })

  it('cuts an accessory by the date of the parent that carries the owner', async () => {
    booted.deviceManager.setDeviceRow(WATCH, {
      ownerUserId: null,
      ownerSince: null,
      parentDeviceId: PHONE,
    })
    expect(placesOf(await read(OWNER), WATCH)).toEqual(['New house'])
  })

  it('fails when the owner cannot be read: the date is unknown, not absent', async () => {
    booted.deviceManager.setDeviceRow(PHONE, new Error('hub unreachable'))
    await expect(read(OWNER)).rejects.toThrow('hub unreachable')
    expect(placesOf(await read(ADMIN), PHONE)).toEqual(['New house', 'Old house', 'not_home'])
  })
})
