import { act, cleanup, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LiveSession } from '../live-session'
import { MediaLivePlayer } from '../media-live-player'
import { accepts, flush, type Rig, rig } from './view-rig'

const OUTSIDE = 'pictureInPictureElement'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, OUTSIDE)
})

function mounted(view: Rig, isAsked?: boolean) {
  // jsdom has neither.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  const sessions: LiveSession[] = []
  const player = (reconnectSignal: number, asked: boolean | undefined): ReactElement => (
    <MediaLivePlayer
      link={view.link}
      camera={615}
      quality="low"
      measureLink={view.measureLink}
      onSession={(session) => {
        if (session !== null) sessions.push(session)
      }}
      posterUrl="poster.jpg"
      reconnectSignal={reconnectSignal}
      {...(asked === undefined ? {} : { isAsked: asked })}
      onHandOver={view.events.handOver}
    />
  )
  const page = render(player(0, isAsked))
  const [session] = sessions
  const video = page.container.querySelector('video')
  if (session === undefined || video === null) throw new Error('no player')
  const reconnects = (signal: number, asked?: boolean): void => page.rerender(player(signal, asked))
  return { page, session, video, reconnects }
}

it('closes its stream, and its picture, when it leaves the page', async () => {
  const view = rig()
  const { page, video } = mounted(view)
  await flush()
  expect(view.openStreams()).toEqual([1])
  expect(video.srcObject).not.toBeNull()
  page.unmount()
  await flush()
  expect(view.openStreams()).toEqual([])
  expect(video.srcObject).toBeNull()
})

it('is away once the small window over a hidden page is closed, and not before', async () => {
  const view = rig()
  const { session, video } = mounted(view)
  const hidden = vi.spyOn(session, 'hidden')
  const visible = vi.spyOn(session, 'visible')
  Object.defineProperty(document, OUTSIDE, { value: video, configurable: true })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(hidden).not.toHaveBeenCalled()
  Object.defineProperty(document, OUTSIDE, { value: null, configurable: true })
  video.dispatchEvent(new Event('leavepictureinpicture'))
  expect(hidden).toHaveBeenCalledTimes(1)
  // The system opened the small window after the page had gone.
  visible.mockClear()
  Object.defineProperty(document, OUTSIDE, { value: video, configurable: true })
  video.dispatchEvent(new Event('enterpictureinpicture'))
  expect(visible).toHaveBeenCalledTimes(1)
})

it('draws the last picture while the video element has none', async () => {
  const view = rig()
  const { page, video } = mounted(view)
  const cover = (): string | null =>
    page.container.querySelector('img')?.getAttribute('src') ?? null
  expect(cover()).toBe('poster.jpg')
  await flush()
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:last')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    Object.create({ drawImage: () => undefined }),
  )
  Object.defineProperty(video, 'videoWidth', { value: 320 })
  Object.defineProperty(video, 'videoHeight', { value: 180 })
  act(() => void video.dispatchEvent(new Event('error')))
  expect(cover()).toBe('data:last')
})

it('tries again at once when the network is back', async () => {
  const view = rig()
  const { session } = mounted(view)
  const tryNow = vi.spyOn(session, 'tryNow')
  window.dispatchEvent(new Event('online'))
  expect(tryNow).toHaveBeenCalledTimes(1)
})

it('tells its session when it is drawn in another size', async () => {
  let told = (): void => undefined
  const disconnect = vi.fn()
  class Observer {
    constructor(callback: () => void) {
      told = callback
    }
    readonly observe = vi.fn()
    readonly disconnect = disconnect
  }
  vi.stubGlobal('ResizeObserver', Observer)
  const { page, session } = mounted(rig())
  const resized = vi.spyOn(session, 'resized')
  told()
  expect(resized).toHaveBeenCalledTimes(1)
  page.unmount()
  expect(disconnect).toHaveBeenCalledTimes(1)
})

it('wakes a camera for a person only: opened by one, and asked again by one', async () => {
  const intents = (view: Rig): readonly unknown[] =>
    view.opens().map(({ start }) => 'intent' in start && start.intent)
  const byItself = rig()
  const { reconnects } = mounted(byItself, false)
  await flush()
  reconnects(1, false)
  await flush()
  reconnects(2)
  await flush()
  expect(intents(byItself)).toEqual(['glance', 'glance', 'play'])
  cleanup()
  const byPerson = rig()
  mounted(byPerson)
  await flush()
  expect(intents(byPerson)).toEqual(['play'])
})

it('is muted until the page says otherwise, and tells what becomes of the sound', async () => {
  const view = rig({ onOpen: (open, socket) => accepts(open, socket, { audio: true }) })
  // jsdom has none of them.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  const states: string[] = []
  const player = (sound: { readonly isMuted?: boolean }): ReactElement => (
    <MediaLivePlayer
      link={view.link}
      camera={615}
      quality="low"
      measureLink={view.measureLink}
      onSound={({ state }) => states.push(state)}
      onHandOver={view.events.handOver}
      {...sound}
    />
  )
  const page = render(player({}))
  await flush()
  const asked = (): readonly boolean[] =>
    view.hub
      .last()
      .said('setAudio')
      .map(({ on }) => on)
  expect(view.opens().map(({ audio }) => audio)).toEqual([false])
  page.rerender(player({ isMuted: false }))
  await flush()
  expect(asked()).toEqual([true])
  page.rerender(player({ isMuted: true }))
  await flush()
  expect(asked()).toEqual([true, false])
  expect(states).toEqual(['muted', 'waiting', 'muted'])
  // The picture's own element never makes a sound.
  expect(page.container.querySelector('video')?.muted).toBe(true)
})
