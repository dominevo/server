/** The person may not see the camera, or not any more: nothing of it stays on the screen. */
import type { MediaRefusalWord } from '@dominevo/types/media-protocol'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Ticket } from '../../connection'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { MediaLivePlayer } from '../media-live-player'
import type { LiveViewState } from '../session-types'
import { accepts, delivers, flush, type Open, rig } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A camera with its still from before and, once it was allowed, its picture. */
function page() {
  const hub: { no: MediaRefusalWord | null; ticket: Ticket } = {
    no: null,
    ticket: { ok: true, ticket: 't' },
  }
  const view = rig({
    mint: async () => hub.ticket,
    onOpen: (open: Open, socket: FakeSocket) => {
      const { stream } = open
      if (hub.no !== null) {
        return socket.say({
          t: 'refused',
          stream,
          command: 'open',
          reason: hub.no,
          fallback: false,
        })
      }
      accepts(open, socket)
      delivers(socket, stream)
    },
  })
  // The video of the fake screen draws; the one on the page is React's own.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:last')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    Object.create({ drawImage: () => undefined }),
  )
  const states: LiveViewState[] = []
  const player = (reconnectSignal: number): ReactElement => (
    <MediaLivePlayer
      link={view.link}
      camera={615}
      quality="low"
      measureLink={view.measureLink}
      posterUrl="poster.jpg"
      reconnectSignal={reconnectSignal}
      onState={(state) => states.push(state)}
      onHandOver={view.events.handOver}
    />
  )
  const { container, rerender } = render(player(0))
  const video = container.querySelector('video')
  if (video === null) throw new Error('no video')
  Object.defineProperties(video, {
    videoWidth: { value: 320 },
    videoHeight: { value: 180 },
    paused: { get: () => false },
  })
  return {
    hub,
    view,
    video,
    states,
    cover: () => container.querySelector('img')?.getAttribute('src') ?? null,
    retry: (signal: number) => act(async () => rerender(player(signal))),
    settle: (ms = 0) => act(() => flush(ms)),
  }
}

const nothingLeft = ({ cover, video, view }: ReturnType<typeof page>): void => {
  expect(cover()).toBeNull()
  expect(video.hasAttribute('src')).toBe(false)
  expect(view.openStreams()).toEqual([])
}
const said = ({ states }: ReturnType<typeof page>): unknown => states.at(-1)

// `not-found` is the one the media socket says, for a camera out of the reach as for one that is gone.
it.each([
  'not-found',
  'scope',
  'revoked',
] as const)('by the word "%s", at the first open', async (word) => {
  const shown = page()
  shown.hub.no = word
  expect(shown.cover()).toBe('poster.jpg')
  await shown.settle()
  const isFinal = word !== 'not-found'
  expect(said(shown)).toEqual({ state: 'error', reason: word, isFinal })
  nothingLeft(shown)
})

it('under a picture: the hub ends the connection, and refuses the next one', async () => {
  const shown = page()
  await shown.settle()
  expect(shown.video.hasAttribute('src')).toBe(true)
  shown.hub.no = 'not-found'
  shown.view.hub.last().say({ t: 'bye', reason: 'access-changed' })
  await shown.settle(1_000)
  expect(said(shown)).toEqual({ state: 'error', reason: 'not-found', isFinal: false })
  nothingLeft(shown)
})

it('a person who gets no ticket any more, with the last picture held as a still', async () => {
  const shown = page()
  await shown.settle()
  shown.hub.ticket = { ok: false, why: 'forbidden', detail: 'FORBIDDEN' }
  act(() => void shown.video.dispatchEvent(new Event('error')))
  expect(shown.cover()).toBe('data:last')
  shown.view.hub.last().drop(1006)
  await shown.settle(1_000)
  expect(said(shown)).toEqual({ state: 'error', reason: 'scope', isFinal: true })
  nothingLeft(shown)
})

it('for another quality: the picture of the old one goes too', async () => {
  const view = rig({
    onOpen: (open, socket) => {
      const { stream, profile } = open
      if (profile === 'high') {
        return socket.say({
          t: 'refused',
          stream,
          command: 'open',
          reason: 'not-found',
          fallback: false,
        })
      }
      accepts(open, socket)
      delivers(socket, stream)
    },
  })
  view.session.start()
  await view.drawn()
  view.session.setQuality('high')
  await flush(20_000)
  expect(view.events.state).toHaveBeenLastCalledWith({
    state: 'error',
    reason: 'not-found',
    isFinal: false,
  })
  expect(view.openStreams()).toEqual([])
  expect(view.screen.video.hasAttribute('src')).toBe(false)
})

it('and a person who may again, and asks, sees it: without the still of before', async () => {
  const shown = page()
  shown.hub.no = 'not-found'
  await shown.settle()
  shown.hub.no = null
  await shown.retry(1)
  await shown.settle()
  expect(shown.video.hasAttribute('src')).toBe(true)
  expect(shown.cover()).toBeNull()
  expect(shown.view.openStreams()).toHaveLength(1)
})
