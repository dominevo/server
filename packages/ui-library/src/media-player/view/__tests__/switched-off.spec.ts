/** The operator switches this protocol off, or the hub restarts, while a view is on it: the view stays. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Ticket } from '../../connection'
import { flush, type Rig, rig } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const lastState = (view: Rig): unknown => view.events.state.mock.calls.at(-1)?.[0]

async function playing(answer: { ticket: Ticket }) {
  const mint = vi.fn(async () => answer.ticket)
  const view = rig({ mint })
  view.session.start()
  await view.drawn()
  expect(lastState(view)).toEqual({ state: 'playing' })
  return { view, mint }
}
/** With a decoder that draws what comes. */
async function watches(view: Rig, seconds: number): Promise<void> {
  for (let second = 0; second < seconds; second += 1) {
    await flush(1_000)
    view.screen.draw()
  }
  await flush()
}
const GOOD: Ticket = { ok: true, ticket: 't' }

it('switched off: says so at once, asks seldom, and plays when it is on again', async () => {
  const answer: { ticket: Ticket } = { ticket: GOOD }
  const { view, mint } = await playing(answer)
  answer.ticket = { ok: false, why: 'switched-off', detail: 'switched-off' }
  view.hub.last().drop(1006)
  await flush(10)
  expect(lastState(view)).toEqual({ state: 'trying-again', reason: 'switched-off', isLong: false })
  mint.mockClear()
  await flush(10 * 60_000)
  expect(mint.mock.calls.length).toBeGreaterThan(5)
  expect(mint.mock.calls.length).toBeLessThanOrEqual(20)
  expect(view.events.handOver).not.toHaveBeenCalled()
  answer.ticket = GOOD
  await watches(view, 40)
  expect(lastState(view)).toEqual({ state: 'playing' })
})

it('switched off, and a person tries again: hears it at once, not after half a minute', async () => {
  const answer: { ticket: Ticket } = { ticket: GOOD }
  const { view } = await playing(answer)
  answer.ticket = { ok: false, why: 'switched-off', detail: 'switched-off' }
  view.hub.last().drop(1006)
  await flush(5_000)
  view.session.reconnect()
  await flush(10)
  expect(lastState(view)).toEqual({ state: 'trying-again', reason: 'switched-off', isLong: false })
})

it('a hub that restarts and does not know the tickets yet: never final, and it plays again', async () => {
  const answer: { ticket: Ticket } = { ticket: GOOD }
  const { view } = await playing(answer)
  answer.ticket = { ok: false, why: 'failed', detail: 'not there yet' }
  view.hub.last().drop(1006)
  await flush(5 * 60_000)
  expect(lastState(view)).toEqual({ state: 'trying-again', reason: 'ticket-refused', isLong: true })
  expect(view.events.handOver).not.toHaveBeenCalled()
  answer.ticket = GOOD
  await watches(view, 40)
  expect(lastState(view)).toEqual({ state: 'playing' })
})
