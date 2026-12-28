/** A page nobody looks at opens no stream, whatever it was waiting for when it went away. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Ticket } from '../../connection'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { accepts, delivers, flush, type Open, type Rig, rig } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const intents = (view: Rig): readonly unknown[] =>
  view.opens().map(({ start }) => 'intent' in start && start.intent)
const profiles = (view: Rig): readonly string[] => view.opens().map(({ profile }) => profile)
const lastState = (view: Rig): unknown => view.events.state.mock.calls.at(-1)?.[0]
const slowTicket = (): Promise<Ticket> =>
  new Promise((done) => setTimeout(() => done({ ok: true, ticket: 't' }), 500))

async function shown(view: Rig): Promise<Rig> {
  view.session.start()
  await view.drawn()
  return view
}

it('while the connection is made: the stream is opened when it is back, and wakes nothing', async () => {
  const view = rig({ mint: slowTicket })
  view.session.start()
  await flush(100)
  view.session.hidden()
  await flush(10_000)
  expect(view.hub.sockets).toHaveLength(1)
  expect(view.opens()).toEqual([])
  view.session.visible()
  await flush(600)
  await view.drawn()
  expect(intents(view)).toEqual(['glance'])
  expect(lastState(view)).toEqual({ state: 'playing' })
})

it('that was away before the view was opened: a person opened it, and sees it now', async () => {
  const view = rig()
  view.session.hidden()
  view.session.start()
  await flush(1_000)
  expect(view.opens()).toEqual([])
  view.session.visible()
  await view.drawn()
  expect(intents(view)).toEqual(['play'])
})

it('while the way to another address is made: the view moves when it is back', async () => {
  let mints = 0
  const view = await shown(
    rig({
      mint: () => (++mints === 1 ? Promise.resolve({ ok: true, ticket: 't' }) : slowTicket()),
    }),
  )
  view.link.moveTo('https://other.example')
  await flush(100)
  view.session.hidden()
  await flush(1_000)
  expect(view.opens()).toHaveLength(1)
  view.session.visible()
  await view.drawn()
  expect(view.hub.last().said('open')).toHaveLength(1)
  expect(view.openStreams()).toHaveLength(1)
})

it('while the link is measured: "Automatic" climbs when it is back', async () => {
  const answers: ((mbps: number) => void)[] = []
  const view = rig({ quality: 'auto' })
  view.measureLink.mockImplementation(() => new Promise((done) => answers.push(done)))
  await shown(view)
  view.session.hidden()
  answers[0]?.(60)
  await flush(1_000)
  expect(profiles(view)).toEqual(['low'])
  view.session.visible()
  await flush()
  answers[1]?.(60)
  await flush()
  expect(profiles(view)).toEqual(['low', 'high'])
})

it('while a refused quality waits: it is asked for when the page is back', async () => {
  const view = await shown(
    rig({
      onOpen: (open: Open, socket: FakeSocket) => {
        const { stream, profile } = open
        if (profile === 'high') {
          const reason = 'source-unavailable'
          return socket.say({ t: 'refused', stream, command: 'open', reason, fallback: false })
        }
        accepts(open, socket)
        delivers(socket, stream)
      },
    }),
  )
  view.session.setQuality('high')
  await flush(500)
  // At once, and then after a second.
  expect(profiles(view)).toEqual(['low', 'high', 'high'])
  view.session.hidden()
  await flush(10_000)
  expect(profiles(view)).toEqual(['low', 'high', 'high'])
  view.session.visible()
  await flush()
  expect(profiles(view)).toEqual(['low', 'high', 'high', 'high'])
})

it('while another quality is chosen: it is asked for when the page is back', async () => {
  const view = await shown(rig())
  view.session.hidden()
  view.session.setQuality('high')
  await flush(10_000)
  expect(profiles(view)).toEqual(['low'])
  view.session.visible()
  await view.drawn()
  expect(profiles(view)).toEqual(['low', 'high'])
  expect(view.openStreams()).toEqual([2])
})

it('while another quality is chosen, and the picture is lost: both are back', async () => {
  const view = await shown(rig())
  view.session.hidden()
  view.session.setQuality('high')
  view.hub.last().drop(1006)
  await flush(10_000)
  expect(profiles(view)).toEqual(['low'])
  view.session.visible()
  await view.drawn()
  await view.drawn()
  expect(profiles(view).at(-1)).toBe('high')
  expect(view.openStreams()).toHaveLength(1)
})
