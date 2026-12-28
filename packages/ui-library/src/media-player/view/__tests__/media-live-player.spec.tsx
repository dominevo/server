import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LiveSession } from '../live-session'
import { MediaLivePlayer } from '../media-live-player'
import { flush, type Rig, rig } from './view-rig'

const OUTSIDE = 'pictureInPictureElement'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, OUTSIDE)
})

function mounted(view: Rig) {
  // jsdom has neither.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  const sessions: LiveSession[] = []
  const page = render(
    <MediaLivePlayer
      link={view.link}
      camera={615}
      quality="low"
      measureLink={view.measureLink}
      onSession={(session) => {
        if (session !== null) sessions.push(session)
      }}
      onFallback={view.events.fallback}
    />,
  )
  const [session] = sessions
  const video = page.container.querySelector('video')
  if (session === undefined || video === null) throw new Error('no player')
  return { page, session, video }
}

it('closes its stream, and its picture, when it leaves the page', async () => {
  const view = rig()
  const { page, video } = mounted(view)
  await flush()
  expect(view.openStreams()).toEqual([1])
  expect(video.hasAttribute('src')).toBe(true)
  page.unmount()
  await flush()
  expect(view.openStreams()).toEqual([])
  expect(video.hasAttribute('src')).toBe(false)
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
