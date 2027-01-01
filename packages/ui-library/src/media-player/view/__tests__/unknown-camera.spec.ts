/**
 * The hub decides once for each connection which cameras a person may see. Just after it started it may
 * not know a camera yet, and then this connection never will: only a new one helps.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { fakeScreen } from '../../sink/__tests__/fake-media'
import { UnknownCamera } from '../unknown-camera'
import { accepts, delivers, flush, type Open, type Rig, rig } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const UNKNOWN = { state: 'error', reason: 'not-found', isFinal: false }
const lastState = (view: Rig): unknown => view.events.state.mock.calls.at(-1)?.[0]

interface Hub {
  readonly view: Rig
  /** Of the connections that are made from now on. */
  knows: boolean
}

/** @param neighbour a camera it always knows. */
function hubOf(neighbour?: number): Hub {
  const reach = new Map<FakeSocket, boolean>()
  const hub: Hub = {
    knows: true,
    view: rig({
      onHello: (socket) => void reach.set(socket, hub.knows),
      onOpen: (open: Open, socket: FakeSocket) => {
        const { stream, camera } = open
        if (reach.get(socket) !== true && camera !== neighbour) {
          const reason = 'not-found'
          return socket.say({ t: 'refused', stream, command: 'open', reason, fallback: false })
        }
        accepts(open, socket)
        delivers(socket, stream)
      },
    }),
  }
  return hub
}

it('asks no more for a view that was closed as it heard of the end', async () => {
  const view = rig()
  const taken = await view.link.acquire()
  if (!taken.ok) throw new Error('no connection')
  const later = vi.fn()
  const unknown: UnknownCamera = new UnknownCamera({
    link: view.link,
    now: () => taken.connection.since,
    asksNow: () => {},
    attaches: () => {},
    ends: () => unknown.close(),
    later,
  })
  unknown.said(taken.connection)
  expect(later).not.toHaveBeenCalled()
})

it('goes at once, is asked for slowly on new connections, and its picture comes back', async () => {
  const hub = hubOf()
  const { view } = hub
  view.session.start()
  await view.drawn()
  hub.knows = false
  view.hub.last().drop(1006)
  await flush(10)
  expect(lastState(view)).toEqual(UNKNOWN)
  expect(view.events.denied).toHaveBeenCalledTimes(1)
  expect(view.screen.video.srcObject).toBeNull()
  expect(view.hub.sockets).toHaveLength(2)
  await flush(25_000)
  expect(view.hub.sockets).toHaveLength(2)
  await flush(5 * 60_000)
  // One question for each connection, and about two a minute.
  expect(view.hub.sockets.length).toBeGreaterThan(8)
  expect(view.hub.sockets.length).toBeLessThan(14)
  expect(view.hub.sockets.slice(1).every((socket) => socket.said('open').length === 1)).toBe(true)
  hub.knows = true
  for (let second = 0; second < 32; second += 1) {
    await flush(1_000)
    view.screen.draw()
  }
  await flush()
  expect(lastState(view)).toEqual({ state: 'playing' })
  expect(view.events.handOver).not.toHaveBeenCalled()
})

it('is said at once on an old connection, not when the new one has answered', async () => {
  let isKnown = true
  let isUp = true
  const view = rig({
    answers: () => isUp,
    onOpen: (open, socket) => {
      const { stream } = open
      if (isKnown) {
        accepts(open, socket)
        return delivers(socket, stream)
      }
      // The next connection gets no answer.
      isUp = false
      socket.say({ t: 'refused', stream, command: 'open', reason: 'not-found', fallback: false })
    },
  })
  view.session.start()
  await view.drawn()
  expect(lastState(view)).toEqual({ state: 'playing' })
  for (let at = 120; at < 40_120; at += 100) {
    view.hub.last().picture(1, at)
    await flush(100)
    view.screen.draw()
  }
  isKnown = false
  view.session.setQuality('high')
  await flush()
  expect(view.events.denied).toHaveBeenCalledTimes(1)
  expect(lastState(view)).toEqual({ state: 'connecting', waitingFor: null })
})

/** Another view plays on a connection whose hub does not know our camera. */
async function besideAnother(): Promise<Hub & { readonly feed: (ms: number) => Promise<void> }> {
  const hub = hubOf(7)
  const { view } = hub
  hub.knows = false
  const screen = fakeScreen()
  view.make(7, screen).start()
  await flush()
  screen.draw()
  await flush()
  expect(view.openStreams()).toEqual([1])
  view.session.start()
  await flush()
  expect(view.events.denied).toHaveBeenCalledTimes(1)
  let at = 120
  const feed = async (ms: number): Promise<void> => {
    for (const end = at + ms; at < end; at += 100) {
      view.hub.sockets[0]?.picture(1, at)
      await flush(100)
      screen.draw()
    }
  }
  return Object.assign(hub, { feed })
}

it('does not cut a view that plays on the same connection', async () => {
  const { view, feed } = await besideAnother()
  await feed(5 * 60_000)
  expect(view.hub.sockets).toHaveLength(1)
  expect(view.openStreams()).toEqual([1])
  // Asking again there is no use.
  expect(view.opens()).toHaveLength(2)
  expect(view.events.trouble).not.toHaveBeenCalled()
})

it('is asked for at once when the hub ends the connection because the rights changed', async () => {
  const hub = await besideAnother()
  const { view } = hub
  await hub.feed(1_000)
  hub.knows = true
  view.hub.last().say({ t: 'bye', reason: 'access-changed' })
  await flush(10)
  expect(view.hub.sockets).toHaveLength(2)
  expect(
    view.hub
      .last()
      .said('open')
      .map(({ camera }) => camera)
      .sort(),
  ).toEqual([615, 7])
  expect(view.openStreams()).toHaveLength(2)
})

it('opens nothing while the page is away, and is asked for on a new one when it is back', async () => {
  const hub = hubOf()
  const { view } = hub
  hub.knows = false
  view.session.start()
  await flush()
  view.session.hidden()
  await flush(5 * 60_000)
  expect(view.opens()).toHaveLength(1)
  hub.knows = true
  view.session.visible()
  await view.drawn()
  expect(view.hub.sockets).toHaveLength(2)
  expect(lastState(view)).toEqual({ state: 'playing' })
})

it('asks for nothing after the view was closed', async () => {
  const hub = hubOf()
  const { view } = hub
  hub.knows = false
  view.session.start()
  await flush()
  view.session.close()
  view.hub.last().drop(1006)
  await flush(5 * 60_000)
  expect(view.opens()).toHaveLength(1)
  expect(view.hub.sockets).toHaveLength(1)
})
