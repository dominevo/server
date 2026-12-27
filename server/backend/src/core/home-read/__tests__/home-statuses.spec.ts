/**
 * Many states read at once (planning#1665): one addon that hangs costs its own devices and no other,
 * and nothing is asked that a device does not have.
 *
 * Disarm checks: the limit for one addon dropped; the time of one call dropped; the time of all dropped; an offline device asked;
 * the devices of two addons in one call.
 */
import { DeviceType } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DeviceAsk, readStatuses } from '../home-statuses.js'
import type { HomeReads } from '../ports.js'
import { device, madeUpHome } from './made-up-home.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const LIMITS = { callMs: 4_000, totalMs: 7_000, atOnce: 4, perOwner: 2 }
const ask = (id: number, addonId: string, caps = ['switch'], online = true): DeviceAsk => ({
  device: {
    ...device(id, `Luce ${id}`, DeviceType.Light, null, { addonId, online }),
    room: null,
    capsKnown: true,
  },
  caps,
})
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i)
const on = { switch: { on: true, lastChangedAt: 1 } }

function home(statuses: HomeReads['statuses']) {
  const made = madeUpHome({ statuses })
  const calls = () => made.asked.map(({ input }) => input)
  return { made, calls }
}

describe('reading the state of many devices', () => {
  it('asks an online device only for what is wanted of it, the devices of one addon together', async () => {
    const { made, calls } = home(async (ids) =>
      Object.fromEntries(ids.map((id) => [String(id), on])),
    )
    const read = await readStatuses(
      made,
      [
        ask(1, 'a'),
        ask(2, 'b'),
        ask(3, 'a'),
        ask(4, 'a', ['switch'], false),
        ask(5, 'a', []),
        ask(6, 'a', ['cover']),
      ],
      LIMITS,
    )
    expect(calls()).toEqual([
      { deviceIds: [1, 3], caps: ['switch'] },
      { deviceIds: [2], caps: ['switch'] },
      { deviceIds: [6], caps: ['cover'] },
    ])
    expect(read.map(({ statuses }) => statuses)).toEqual([on, on, on, {}, {}, on])
  })

  it('answers with the rest when an addon hangs, and keeps to its bound of time', async () => {
    const hanging = range(100, 60)
    const { made, calls } = home((ids) =>
      ids.some((id) => id >= 100)
        ? new Promise(() => undefined)
        : Promise.resolve(Object.fromEntries(ids.map((id) => [String(id), on]))),
    )
    const devices = [
      ...hanging.map((id) => ask(id, 'dead')),
      ...range(1, 40).map((id) => ask(id, 'alive')),
    ]
    const startedAt = Date.now()
    const reading = readStatuses(made, devices, LIMITS).then((read) => ({
      read,
      ms: Date.now() - startedAt,
    }))
    await vi.advanceTimersByTimeAsync(30_000)
    const { read, ms } = await reading
    expect(ms).toBe(LIMITS.totalMs)
    const states = read.map(({ device: { addonId }, statuses }) => [
      addonId,
      Object.keys(statuses).length,
    ])
    expect(states.filter(([owner]) => owner === 'alive')).toEqual(
      range(1, 40).map(() => ['alive', 1]),
    )
    expect(states.filter(([owner]) => owner === 'dead')).toEqual(hanging.map(() => ['dead', 0]))
    const asked = calls().length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls()).toHaveLength(asked)
  })

  it('a call that hangs gives its place to the rest of the same addon', async () => {
    const { made } = home((ids) =>
      ids.some((id) => id <= 20)
        ? new Promise(() => undefined)
        : Promise.resolve(Object.fromEntries(ids.map((id) => [String(id), on]))),
    )
    const reading = readStatuses(
      made,
      range(1, 30).map((id) => ask(id, 'one')),
      LIMITS,
    )
    await vi.advanceTimersByTimeAsync(30_000)
    const answered = (await reading).filter(({ statuses }) => 'switch' in statuses)
    expect(answered.map(({ device: { id } }) => id)).toEqual(range(21, 10))
  })

  it('never has more than two calls open for one addon', async () => {
    let open = 0
    let most = 0
    const { made } = home(async () => {
      open += 1
      most = Math.max(most, open)
      await new Promise((resolve) => setTimeout(resolve, 10))
      open -= 1
      return {}
    })
    const done = readStatuses(
      made,
      range(1, 60).map((id) => ask(id, 'one')),
      LIMITS,
    )
    await vi.advanceTimersByTimeAsync(1_000)
    await done
    expect(most).toBe(2)
  })
})
