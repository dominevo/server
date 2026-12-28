/** A quality the hub refuses while the picture goes on in another: asked for again at a pace of its own. */
import type { MediaRefusalWord } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { accepts, delivers, flush, type Open, type Rig, rig } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

interface Hub {
  readonly view: Rig
  /** `null`: every quality is served. */
  refuse: MediaRefusalWord | null
  /** When each open for the high quality came. */
  readonly asked: number[]
}

/** Low plays, and has for longer than a pace needs to start from the beginning. */
async function playsLow(reason: MediaRefusalWord): Promise<Hub> {
  const asked: number[] = []
  const hub: Hub = {
    refuse: reason,
    asked,
    view: rig({
      onOpen: (open: Open, socket: FakeSocket) => {
        if (open.profile !== 'low') asked.push(Date.now())
        if (open.profile !== 'low' && hub.refuse !== null) {
          const { stream } = open
          return socket.say({
            t: 'refused',
            stream,
            command: 'open',
            reason: hub.refuse,
            fallback: false,
          })
        }
        accepts(open, socket)
        delivers(socket, open.stream)
      },
    }),
  }
  hub.view.session.start()
  await hub.view.drawn()
  await plays(hub, 31_000)
  return hub
}

/** The low picture goes on, and each frame is drawn. */
let at = 120
async function plays({ view }: Hub, ms: number): Promise<void> {
  for (const end = at + ms; at < end; at += 100) {
    view.hub.last().picture(1, at)
    await flush(100)
    view.screen.draw()
  }
}
beforeEach(() => void (at = 120))

const pausesOf = ({ asked }: Hub): readonly number[] =>
  asked.slice(1).map((time, index) => Math.round((time - (asked[index] ?? 0)) / 1_000))

it('is asked for ever more slowly, however well the old picture plays', async () => {
  const hub = await playsLow('source-unavailable')
  hub.view.session.setQuality('high')
  await plays(hub, 100_000)
  expect(pausesOf(hub)).toEqual([0, 1, 2, 4, 8, 16, 30, 30])
  // The person chose once.
  const intents = hub.view.opens().map(({ start }) => 'intent' in start && start.intent)
  expect(intents.slice(0, 4)).toEqual(['play', 'play', 'glance', 'glance'])
  expect(hub.view.openStreams()).toEqual([1])
  expect(hub.view.events.state).toHaveBeenLastCalledWith({ state: 'playing' })
})

it('of a hub that is busy: never sooner than it may be asked', async () => {
  const hub = await playsLow('busy')
  hub.view.session.setQuality('high')
  await plays(hub, 55_000)
  expect(pausesOf(hub)).toEqual([10, 10, 10, 10, 10])
})

it('is shown as soon as it is served, and the pace starts over for the next choice', async () => {
  const hub = await playsLow('source-unavailable')
  hub.view.session.setQuality('high')
  await plays(hub, 20_000)
  expect(hub.asked).toHaveLength(6)
  // A person chooses: at once, from the shortest pause.
  hub.view.session.setQuality('low')
  await plays(hub, 1_000)
  hub.asked.length = 0
  hub.view.session.setQuality('high')
  await plays(hub, 1_500)
  expect(pausesOf(hub)).toEqual([0, 1])
  hub.refuse = null
  await plays(hub, 2_000)
  await hub.view.drawn()
  expect(hub.view.openStreams()).toHaveLength(1)
  expect(hub.view.opens().at(-1)?.profile).toBe('high')
})
