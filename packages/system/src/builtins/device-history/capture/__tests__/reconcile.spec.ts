import { DeviceType } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { type Harness, makeHarness } from '../../__tests__/support/harness.js'
import { emitState, rawOf } from '../../__tests__/support/read-helpers.js'

let h: Harness
afterEach(async () => {
  await h.close()
})

const BATTERY = 'cap:battery.level'
const FIVE_MIN = 300_000

describe('reconcile', () => {
  it('fills a change whose event was dropped, stamped at the reconcile time', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.Sensor } })
    emitState(h, 1, 'battery', { level: 80 })
    await h.settle()
    // The event announcing 70 never arrives; the mirror knows it.
    h.advance(FIVE_MIN)
    h.setSnapshots({ '1': { battery: { level: 70 } } })
    await h.runtime.reconcile()
    await h.settle()
    const points = await rawOf(h, BATTERY, 1)
    expect(points.map((p) => p.value)).toEqual([80, 70])
    expect(points[1]?.ts).toBe(h.now())
    expect(h.runtime.status().capture.reconciledPoints).toBe(1)
  })

  it('records the baseline of a series it has never seen', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.Sensor } })
    h.setSnapshots({ '1': { battery: { level: 55 } } })
    await h.runtime.reconcile()
    await h.settle()
    expect((await rawOf(h, BATTERY, 1)).map((p) => p.value)).toEqual([55])
  })

  it('adds nothing when the mirror agrees with what is recorded', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.Sensor } })
    emitState(h, 1, 'battery', { level: 80 })
    await h.settle()
    h.advance(FIVE_MIN)
    h.setSnapshots({ '1': { battery: { level: 80 } } })
    await h.runtime.reconcile()
    await h.settle()
    expect(await rawOf(h, BATTERY, 1)).toHaveLength(1)
    expect(h.runtime.status().capture.reconciledPoints).toBe(0)
  })

  it('a FAILED read changes nothing: no point, no run counted, and it says so (D49)', async () => {
    h = await makeHarness({
      devices: { 1: DeviceType.Sensor },
      snapshots: new Error('hub unreachable'),
    })
    const status = h.runtime.status()
    expect(status.capture.reconcileFailures).toBe(1)
    expect(status.capture.reconcileRuns).toBe(0)
    expect(status.capture.lastReconcileAt).toBeNull()
    expect(status.ready).toBe(false)
    expect(status.capture.pointsEmitted).toBe(0)
    expect(
      h.logs.some((l) => l.level === 'warn' && l.message.includes('reconcile read failed')),
    ).toBe(true)
    // The next pass, with the hub back, works.
    h.setSnapshots({ '1': { battery: { level: 12 } } })
    await h.runtime.reconcile()
    await h.settle()
    expect((await rawOf(h, BATTERY, 1)).map((p) => p.value)).toEqual([12])
    expect(h.runtime.status().ready).toBe(true)
  })

  it('skips a container, an opted-out device and a camera motion field', async () => {
    h = await makeHarness({
      devices: { 1: DeviceType.Container, 2: DeviceType.Sensor, 3: DeviceType.Camera },
    })
    await h.runtime.setEnabled(2, false)
    h.setSnapshots({
      '1': { battery: { level: 1 } },
      '2': { battery: { level: 2 } },
      '3': { motion: { detected: true } },
    })
    await h.runtime.reconcile()
    await h.settle()
    expect(h.runtime.registry.all()).toHaveLength(0)
  })

  it('dates a missed place by the slice, never by the reconcile: a new owner must not read it as theirs', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.PersonalDevice } })
    const seen = h.now()
    h.advance(FIVE_MIN)
    h.setSnapshots({
      '1': {
        location: { latitude: 10, longitude: 20, fixAt: seen, lastChangedAt: seen },
        presence: { state: 'Old house', location: null, gps: null, lastChangedAt: seen },
      },
    })
    await h.runtime.reconcile()
    await h.settle()
    expect((await rawOf(h, 'cap:location.latitude', 1)).map((p) => p.ts)).toEqual([seen])
    expect((await rawOf(h, 'cap:presence.state', 1)).map((p) => p.ts)).toEqual([seen])
  })

  it('leaves out a place older than the newest point, or one whose time is not known', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.PersonalDevice } })
    const old = h.now()
    h.advance(FIVE_MIN)
    // The trail of a report is in the history, its live slice has not moved yet.
    await h.runtime.capture.backfill(
      1,
      'location',
      [{ at: h.now(), slice: { latitude: 12, longitude: 22 } }],
      h.now(),
    )
    h.setSnapshots({
      '1': {
        location: { latitude: 10, longitude: 20, fixAt: old, lastChangedAt: old },
        presence: { state: 'Old house', location: null, gps: null },
      },
    })
    await h.runtime.reconcile()
    await h.settle()
    expect((await rawOf(h, 'cap:location.latitude', 1)).map((p) => p.value)).toEqual([12])
    expect(await rawOf(h, 'cap:presence.state', 1)).toEqual([])
    expect(h.runtime.status().capture.skipped).toMatchObject({ 'position-not-newer': 3 })
  })

  it('drops a place still waiting for the capture floor once the position is forgotten', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.PersonalDevice } })
    emitState(h, 1, 'location', { latitude: 10, longitude: 20 })
    h.advance(1_000)
    emitState(h, 1, 'location', { latitude: 11, longitude: 21 })
    h.advance(1_000)
    emitState(h, 1, 'location', { latitude: null, longitude: null })
    h.advance(FIVE_MIN)
    await h.settle()
    expect((await rawOf(h, 'cap:location.latitude', 1)).map((p) => p.value)).toEqual([10])
  })

  // A former owner's last place must not hide the first one of the new owner (D1250): with the past
  // cut, a point skipped as "unchanged" leaves the new owner with no position at all.
  it.each([
    'live',
    'trail',
  ] as const)('records the first place after the position was forgotten, the same as before it (%s)', async (path) => {
    h = await makeHarness({ devices: { 1: DeviceType.PersonalDevice } })
    const place = { latitude: 10, longitude: 20, speed: null }
    emitState(h, 1, 'location', place)
    h.advance(FIVE_MIN)
    emitState(h, 1, 'location', { latitude: null, longitude: null, speed: null })
    h.advance(FIVE_MIN)
    const back = h.now()
    if (path === 'live') emitState(h, 1, 'location', place)
    else await h.runtime.capture.backfill(1, 'location', [{ at: back, slice: place }], back)
    h.advance(FIVE_MIN)
    // Compared again from here on: the same place once more is no point.
    emitState(h, 1, 'location', place)
    await h.settle()
    for (const field of ['latitude', 'longitude']) {
      const points = await rawOf(h, `cap:location.${field}`, 1)
      expect(points).toHaveLength(2)
      expect(points[1]?.ts).toBe(back)
    }
  })

  it('never takes a fix from before the newest point, also after the position was forgotten', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.PersonalDevice } })
    const old = h.now()
    h.advance(FIVE_MIN)
    emitState(h, 1, 'location', { latitude: 10, longitude: 20 })
    emitState(h, 1, 'location', { latitude: null, longitude: null })
    const late = [{ at: old, slice: { latitude: 10, longitude: 20 } }]
    const result = await h.runtime.capture.backfill(1, 'location', late, h.now())
    await h.settle()
    expect(result.refused.map((r) => r.reason)).toEqual(['out-of-order', 'out-of-order'])
    expect(await rawOf(h, 'cap:location.latitude', 1)).toHaveLength(1)
  })

  it('still compares a field that one fix lacks: only a position that is gone starts again', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.PersonalDevice } })
    emitState(h, 1, 'location', { latitude: 10, longitude: 20, speed: 3 })
    h.advance(FIVE_MIN)
    emitState(h, 1, 'location', { latitude: 11, longitude: 21, speed: null })
    h.advance(FIVE_MIN)
    emitState(h, 1, 'location', { latitude: 12, longitude: 22, speed: 3 })
    await h.settle()
    expect(await rawOf(h, 'cap:location.speed', 1)).toHaveLength(1)
  })

  // Only a personal device changes owner with its position: everyone else is healed as before.
  it.each([
    ['its newest state is hours old', { lastChangedAt: 1 }],
    ['it does not say when', {}],
  ])('heals a missed presence of another provider, stamped now, when %s', async (_when, clock) => {
    h = await makeHarness({ devices: { 1: DeviceType.Presence } })
    emitState(h, 1, 'presence', { state: 'unknown' })
    await h.settle()
    h.advance(FIVE_MIN)
    h.setSnapshots({ '1': { presence: { state: 'home', location: null, gps: null, ...clock } } })
    await h.runtime.reconcile()
    await h.settle()
    const points = await rawOf(h, 'cap:presence.state', 1)
    expect(points).toHaveLength(2)
    expect(points[1]?.ts).toBe(h.now())
  })

  it('keeps the last position of a car waiting for the capture floor when its next fix is empty', async () => {
    h = await makeHarness({ devices: { 1: DeviceType.Sensor } })
    emitState(h, 1, 'location', { latitude: 10, longitude: 20 })
    h.advance(1_000)
    emitState(h, 1, 'location', { latitude: 11, longitude: 21 })
    h.advance(1_000)
    emitState(h, 1, 'location', { latitude: null, longitude: null })
    h.advance(FIVE_MIN)
    await h.settle()
    expect((await rawOf(h, 'cap:location.latitude', 1)).map((p) => p.value)).toEqual([10, 11])
  })
})
