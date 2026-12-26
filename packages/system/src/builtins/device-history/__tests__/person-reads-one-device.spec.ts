/**
 * The provider half of "a person reads the devices they were granted" (planning#1422). The hub's
 * check reads the top-level `deviceId` and lets unknown keys through, so what the provider reads
 * must be that id alone: a `subject` a client adds, or a series key recorded for another device,
 * answers nothing of that device. Through the REAL addon and a real `history.db`.
 */
import type { CapCaller } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { type AddonWorld, openAddonWorld } from './support/addon-world.js'

const MINE = 7
const OTHER = 8
const HOUR = 3_600_000
const KEY = 'cap:temperature-sensor.temperature'
const caller: CapCaller = { userId: 'bob', isAdmin: false }

let world: AddonWorld | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

async function boot() {
  const w = await openAddonWorld([{ id: MINE }, { id: OTHER }])
  world = w
  const now = Date.now()
  await w.record(OTHER, 'temperature-sensor', [
    { at: now - 2 * HOUR, slice: { temperature: 20 } },
    { at: now - HOUR, slice: { temperature: 25 } },
  ])
  const window = { key: KEY, from: now - 24 * HOUR, to: now }
  const values = async (input: Record<string, unknown>) =>
    (await w.query({ ...window, ...input }, caller)).series.flatMap((s) =>
      s.points.map((p) => p.last),
    )
  const keys = async (input: Record<string, unknown>) =>
    (await w.list(input, caller)).map((s) => s.key)
  return { values, keys }
}

describe('device-history: one call reads one device', () => {
  it('a subject or a list beside the device id reaches no other device', async () => {
    const w = await boot()
    // Control: the other device does have the series.
    expect(await w.values({ deviceId: OTHER })).toEqual([20, 25])
    expect(await w.keys({ deviceId: OTHER })).toContain(KEY)

    const beside = { subject: { kind: 'device', deviceId: OTHER }, deviceIds: [OTHER] }
    expect(await w.values({ deviceId: MINE, ...beside })).toEqual([])
    expect(await w.keys({ deviceId: MINE, ...beside })).toEqual([])
  })

  it('a series key recorded for another device answers nothing', async () => {
    const w = await boot()
    for (const key of [KEY, `${OTHER}:${KEY}`, `device:${OTHER}/${KEY}`]) {
      expect(await w.values({ deviceId: MINE, key }), key).toEqual([])
    }
  })
})
