/**
 * The cameras a person stopped for themselves (planning#1504): durable, per person, and never lost
 * or resurrected by a read or a write that failed.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { removeNcDeviceRows } from '../device-removal.js'
import { NcMyDeviceStopStore } from '../my-device-stop-store.js'
import { makeNcRecords, ncTable, seedRows, withNcFaults } from './support/nc-test-deps.js'

describe('NcMyDeviceStopStore', () => {
  let world: InMemoryRecords
  const open = (records = world.records): NcMyDeviceStopStore =>
    new NcMyDeviceStopStore({ records, logger: makeSilentLogger(), now: () => 1_000 })

  beforeEach(() => {
    world = makeNcRecords()
  })

  it('keeps a stop per person and camera, across a restart', async () => {
    const first = open()
    await first.load()
    await first.set('alice', 12, true)
    await first.set('alice', 7, true)
    await first.set('bob', 7, true)

    const restarted = open()
    await restarted.load()
    expect(await restarted.listFor('alice')).toEqual([7, 12])
    expect(await restarted.listFor('bob')).toEqual([7])
    expect(restarted.isStopped('bob', 12)).toBe(false)
  })

  it('is idempotent both ways, and a restarted camera stays so after a restart', async () => {
    const stops = open()
    await stops.set('alice', 7, true)
    await stops.set('alice', 7, true)
    expect(ncTable(world, 'my-device-stops').size).toBe(1)
    await stops.set('alice', 7, false)
    await stops.set('alice', 7, false)

    const restarted = open()
    expect(await restarted.listFor('alice')).toEqual([])
  })

  it('a write that does not land throws and changes nothing', async () => {
    const stops = open()
    await stops.set('alice', 7, true)
    const failing = open(withNcFaults(world, { write: () => 'store down' }).records)
    await failing.load()

    await expect(failing.set('alice', 8, true)).rejects.toThrow('store down')
    await expect(failing.set('alice', 7, false)).rejects.toThrow('store down')
    expect(await failing.listFor('alice')).toEqual([7])
  })

  it('a failed read keeps the last answer; before any answer the list refuses to say "none"', async () => {
    let down = false
    const flaky = open(withNcFaults(world, { read: () => (down ? 'store down' : null) }).records)
    await flaky.set('alice', 7, true)
    await flaky.load()
    down = true
    await flaky.load()
    expect(flaky.isStopped('alice', 7)).toBe(true)

    const never = open(withNcFaults(world, { read: () => 'store down' }).records)
    await expect(never.listFor('alice')).rejects.toThrow('could not be read')
  })

  it('a read begun before a stop does not put the old answer back', async () => {
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = withNcFaults(world, {
      // The rows are read at once and handed over late.
      aroundQuery: async (_kind, read) => {
        const rows = await read()
        await held
        return rows
      },
    })
    const stops = open(slow.records)
    const reading = stops.load()
    const writing = stops.set('alice', 7, true)
    await new Promise((resolve) => setImmediate(resolve))
    release()
    await Promise.all([reading, writing])
    expect(stops.isStopped('alice', 7)).toBe(true)
  })

  it('a malformed row stops nothing', async () => {
    seedRows(world, 'my-device-stops', [{ id: 'junk', data: { userId: '', deviceId: 'x' } }])
    const stops = open()
    await stops.load()
    expect(stops.isStoppedByAnyone(7)).toBe(false)
  })

  it('goes with the camera when it is removed, for everybody, and only that camera', async () => {
    const stops = open()
    await stops.set('alice', 7, true)
    await stops.set('bob', 7, true)
    await stops.set('alice', 8, true)

    const counts = await removeNcDeviceRows(
      {
        records: world.records,
        logger: makeSilentLogger(),
        evictMirrors: (deviceId) => stops.evictDevice(deviceId),
      },
      7,
    )

    expect(counts['nc-my-device-stops']).toBe(2)
    expect(stops.isStoppedByAnyone(7)).toBe(false)
    const restarted = open()
    expect(await restarted.listFor('alice')).toEqual([8])
    expect(await restarted.listFor('bob')).toEqual([])
  })
})
