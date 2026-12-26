/**
 * What a person is answered about a device they may read (planning#1422): nothing learned from
 * somebody else's device, no position unless it is their own device, no free text, and a bounded
 * amount of rows. Two people, a device each, through the REAL addon and a real `history.db`.
 * Names and coordinates are invented.
 */
import { type CapCaller, DeviceType } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { type AddonWorld, openAddonWorld } from './support/addon-world.js'

const ANNA_PHONE = 7
const BOB_PHONE = 8
const CAR = 9
const ANNA_SENSOR = 17
const BOB_SENSOR = 18
const LOCK = 19
const HOUR = 3_600_000
const anna: CapCaller = { userId: 'anna', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const root: CapCaller = { userId: 'root', isAdmin: true }
const PRESENCE = 'cap:presence.state'
const LATITUDE = 'cap:location.latitude'
const WORD = 'cap:enum-sensor.value'
const LOCK_STATE = 'cap:lock-control.state'

let world: AddonWorld | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

async function boot() {
  const phone = { type: DeviceType.PersonalDevice }
  const w = await openAddonWorld([
    { id: ANNA_PHONE, ...phone, ownerUserId: 'anna' },
    { id: BOB_PHONE, ...phone, ownerUserId: 'bob' },
    { id: CAR, type: DeviceType.Vehicle },
    { id: ANNA_SENSOR, parentDeviceId: ANNA_PHONE },
    { id: BOB_SENSOR, parentDeviceId: BOB_PHONE },
    { id: LOCK, type: DeviceType.Lock },
  ])
  world = w
  const now = Date.now()
  const at = now - HOUR
  await w.record(ANNA_PHONE, 'presence', [
    { at: at - 1, slice: { state: 'Anna clinic' } },
    { at, slice: { state: 'Anna school' } },
  ])
  await w.record(BOB_PHONE, 'presence', [{ at, slice: { state: 'Bob gym' } }])
  await w.record(ANNA_SENSOR, 'enum-sensor', [{ at, slice: { value: 'Anna network' } }])
  await w.record(BOB_SENSOR, 'enum-sensor', [{ at, slice: { value: 'Bob network' } }])
  for (const id of [ANNA_PHONE, BOB_PHONE, CAR]) {
    await w.record(id, 'location', [{ at, slice: { latitude: id, longitude: id } }])
  }
  // A word outside the declared list, learned from another device.
  await w.record(LOCK, 'lock-control', [{ at, slice: { state: 'locked' } }])
  await w.record(ANNA_SENSOR, 'lock-control', [{ at, slice: { state: 'Anna words' } }])
  const window = { from: now - 24 * HOUR, to: now }
  return { w, window }
}

describe('device-history: what a person learns of other devices', () => {
  it('no answer holds a word another device wrote, in any field', async () => {
    const { w, window } = await boot()
    // Control: the hub did learn all of them under one key.
    const learned = (await w.list({ deviceId: BOB_PHONE }, root)).find((s) => s.key === PRESENCE)
    expect(learned?.values).toEqual(['Anna clinic', 'Anna school', 'Bob gym'])

    for (const deviceId of [BOB_PHONE, BOB_SENSOR, LOCK]) {
      const list = await w.list({ deviceId }, bob)
      expect(JSON.stringify(list), String(deviceId)).not.toContain('Anna')
      for (const { key } of list.filter((s) => s.wordsWithheld !== true)) {
        const answer = await w.query({ deviceId, key, ...window }, bob)
        expect(JSON.stringify(answer), key).not.toContain('Anna')
      }
    }
  })

  it('an open list is not given: the points carry the words this device used, and no position in the list', async () => {
    const { w, window } = await boot()
    const mine = (await w.list({ deviceId: BOB_PHONE }, bob)).find((s) => s.key === PRESENCE)
    expect(mine?.values).toBeNull()
    const { series } = await w.query({ deviceId: BOB_PHONE, key: PRESENCE, ...window }, bob)
    // An ordinal of 2 would say two words came before, and match another device's.
    expect(series[0]?.points.map((p) => [p.state, p.last, p.min, p.max])).toEqual([
      ['Bob gym', null, 0, 0],
    ])
    const later = { ...window, from: window.to - 1 }
    const held = await w.query({ deviceId: BOB_PHONE, key: PRESENCE, ...later }, bob)
    expect(held.series[0]?.before).toMatchObject({ state: 'Bob gym', value: null })
    const all = await w.query({ deviceId: BOB_PHONE, key: PRESENCE, ...window }, root)
    expect(all.series[0]?.points[0]?.last).toBe(2)
  })

  it('a closed list keeps its positions, with the learned words blank', async () => {
    const { w, window } = await boot()
    const lock = (caller: CapCaller) =>
      w.list({ deviceId: LOCK }, caller).then((l) => l.find((s) => s.key === LOCK_STATE)?.values)
    const all = await lock(root)
    expect(all).toContain('Anna words')
    // Nor does the length of the list say how many words the hub learned.
    expect(all?.at(-1)).toBe('Anna words')
    expect(await lock(bob)).toEqual(all?.slice(0, -1))
    const { series } = await w.query({ deviceId: LOCK, key: LOCK_STATE, ...window }, bob)
    const [point] = series[0]?.points ?? []
    expect(all?.[point?.last ?? -1]).toBe('locked')
  })
})

describe("device-history: the positions of a device are its owner's", () => {
  it('somebody a phone is shared with finds no position series, and is refused one by name', async () => {
    const { w, window } = await boot()
    for (const key of [LATITUDE, PRESENCE]) {
      expect((await w.list({ deviceId: ANNA_PHONE }, anna)).map((s) => s.key)).toContain(key)
      expect((await w.list({ deviceId: ANNA_PHONE }, root)).map((s) => s.key)).toContain(key)
      expect((await w.list({ deviceId: ANNA_PHONE }, bob)).map((s) => s.key)).not.toContain(key)
      const asked = { deviceId: ANNA_PHONE, key, ...window }
      expect((await w.query(asked, anna)).series[0]?.points.length).toBeGreaterThan(0)
      expect((await w.query(asked, root)).series[0]?.points.length).toBeGreaterThan(0)
      await expect(w.query(asked, bob)).rejects.toThrow(/^forbidden: /)
    }
  })

  it('a vehicle nobody owns answers administrators and addons only', async () => {
    const { w, window } = await boot()
    const asked = { deviceId: CAR, key: LATITUDE, ...window }
    await expect(w.query(asked, bob)).rejects.toThrow(/^forbidden: /)
    expect(await w.list({ deviceId: CAR }, bob)).toEqual([])
    expect((await w.query(asked, root)).series[0]?.points).toHaveLength(1)
    expect((await w.query(asked)).series[0]?.points).toHaveLength(1)
  })
})

describe('device-history: free text is for administrators', () => {
  it('a person is told the words are withheld, on their own device too', async () => {
    const { w, window } = await boot()
    const find = async (caller?: CapCaller) =>
      (await w.list({ deviceId: BOB_SENSOR }, caller)).find((s) => s.key === WORD)
    expect(await find(bob)).toMatchObject({ wordsWithheld: true, values: null })
    const asked = { deviceId: BOB_SENSOR, key: WORD, ...window }
    await expect(w.query(asked, bob)).rejects.toThrow(/^forbidden: /)
    for (const caller of [root, undefined]) {
      expect((await find(caller))?.wordsWithheld).toBeUndefined()
      const { series } = await w.query(asked, caller)
      expect(series[0]?.points.map((p) => p.state)).toEqual(['Bob network'])
    }
  })
})

describe('device-history: what one call of a person may read', () => {
  const SCOPES = 20
  const CHANGES = 400

  it('the bound is one total over every scope, not one for each', async () => {
    const { w, window } = await boot()
    await w.record(
      LOCK,
      'consumables',
      Array.from({ length: CHANGES }, (_, i) => ({
        at: window.to - HOUR + i * 1000,
        slice: {
          items: Array.from({ length: SCOPES }, (_unused, n) => ({
            key: `item-${String(n)}`,
            label: `Item ${String(n)}`,
            level: (i % 2) * 50,
          })),
        },
      })),
    )
    const key = (await w.list({ deviceId: LOCK }, root)).find((s) => s.scope === 'item-0')?.key
    const ask = async (caller: CapCaller, scope?: string) => {
      const input = { deviceId: LOCK, key, maxPoints: 5000, ...window, ...(scope && { scope }) }
      const { series, truncated } = await w.query(input, caller)
      return { scopes: series.length, rows: series.flatMap((s) => s.points).length, truncated }
    }
    expect(await ask(root)).toEqual({ scopes: SCOPES, rows: SCOPES * CHANGES, truncated: false })
    expect(await ask(bob)).toEqual({ scopes: SCOPES, rows: 5000, truncated: true })
    // A chart that is not whole leaves a line, on the device, with what was asked.
    expect(w.logged()).toContainEqual({
      tags: { deviceId: LOCK },
      meta: { key, resolution: 'raw', maxPoints: 5000, series: SCOPES, points: 5000 },
    })
    await w.queryMany({ items: [{ deviceId: LOCK, key, scope: 'item-0' }], ...window })
    expect(w.logged().at(-1)).toMatchObject({
      tags: { deviceId: LOCK },
      meta: { key, series: 1, points: 100 },
    })
    // One scope is not cut by the others.
    expect(await ask(bob, 'item-0')).toEqual({ scopes: 1, rows: CHANGES, truncated: false })
  })
})
