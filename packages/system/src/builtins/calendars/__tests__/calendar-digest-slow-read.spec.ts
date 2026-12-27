/**
 * A digest whose calendars do not answer leaves without them after its grace (planning#1661): the
 * limit of the engine is above the slowest read, and "every calendar" has a slowest read too.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { digestReadWorstMs } from '../digest/digest-read.js'
import {
  CONFIG,
  digestBodyRow,
  digestWorld,
  MIN,
  type DigestWorld,
} from './support/digest-world.js'

/** The time the addon gives one calendar. */
const TIMEOUT_MS = 8_000

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** One pass, with the clock of the timers running until it ends. Answers how long it took. */
async function passOf(producer: { readonly tick: () => Promise<void> }): Promise<number> {
  const from = performance.now()
  let endedMs: number | null = null
  void producer.tick().then(() => {
    endedMs = performance.now()
  })
  for (let i = 0; i < 600 && endedMs === null; i += 1) await vi.advanceTimersByTimeAsync(TIMEOUT_MS)
  if (endedMs === null) throw new Error('the pass never ended')
  return endedMs - from
}

async function hungWorld(count: number): Promise<DigestWorld> {
  const w = await digestWorld()
  w.readTimeoutMs = TIMEOUT_MS
  const hung = Array.from({ length: count - 1 }, (_, i) => `hung${String(i)}`)
  w.calendarIds = ['work', ...hung]
  w.duringRead = (ids) => (ids.includes('work') ? Promise.resolve() : new Promise(() => {}))
  return w
}

it.each([
  ['the most calendars a digest may name', 64, true],
  ['every calendar of a source that has many', 1_000, false],
])('%s: it leaves after the grace, without those that hang', async (_what, count, named) => {
  const w = await hungWorld(count)
  const calendars = named ? { calendars: w.calendarIds.map((id) => `src:${id}`) } : {}
  await w.store.create('r1', digestBodyRow({ config: { ...CONFIG, ...calendars } }))
  const producer = w.producer()
  expect(await passOf(producer)).toBeLessThanOrEqual(digestReadWorstMs(TIMEOUT_MS))
  expect(w.raised).toHaveLength(0)
  expect(w.logger.lines.join()).toContain('calendars not read')
  w.now += 11 * MIN
  await passOf(producer)
  expect(w.raised).toHaveLength(1)
  expect(w.raised[0]?.body).toContain('Dentist')
})

it('installed sources that nobody lists do not hold it up either', async () => {
  const w = await digestWorld()
  w.readTimeoutMs = TIMEOUT_MS
  w.installedNever = true
  await w.store.create('r1', digestBodyRow())
  const producer = w.producer()
  await passOf(producer)
  w.now += 11 * MIN
  await passOf(producer)
  expect(w.raised).toHaveLength(1)
})
