import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchPictures } from '../watch-pictures'
import { type FakeScreen, fakeScreen } from './fake-media'

/** Two refreshes of the screen, and some more. */
const REFRESHES_MS = 100

interface Watched {
  readonly screen: FakeScreen
  readonly told: number[]
  readonly stop: () => void
  /** The playhead is sent there and arrives; the browser tells of no picture by itself. */
  readonly arrives: (atS: number) => void
}

function watched(): Watched {
  const screen = fakeScreen()
  Object.defineProperty(screen.video, 'readyState', { value: HTMLMediaElement.HAVE_CURRENT_DATA })
  const told: number[] = []
  const stop = watchPictures(screen.video, (atS) => told.push(atS))
  const arrives = (atS: number): void => {
    screen.video.currentTime = atS
    screen.seeks(false)
  }
  return { screen, told, stop, arrives }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the pictures a browser tells of', () => {
  it('tells of the one it stands at, when the browser told only of the one before', () => {
    const { screen, told, arrives } = watched()
    screen.video.pause()
    screen.draw(11.076)
    arrives(11.186)
    vi.advanceTimersByTime(REFRESHES_MS)
    expect(told).toEqual([11.076, 11.186])
  })

  it('tells of none twice', () => {
    const { screen, told, arrives } = watched()
    screen.video.pause()
    arrives(11.186)
    screen.draw(11.176)
    screen.video.currentTime = 11.186
    vi.advanceTimersByTime(REFRESHES_MS)
    expect(told).toEqual([11.176])
  })

  it('leaves a picture that plays to the browser', () => {
    const { told, arrives } = watched()
    arrives(11.186)
    vi.advanceTimersByTime(REFRESHES_MS)
    expect(told).toEqual([])
  })

  it('is silent once it is over', () => {
    const { screen, told, stop, arrives } = watched()
    screen.video.pause()
    arrives(11.186)
    stop()
    vi.advanceTimersByTime(REFRESHES_MS)
    expect(told).toEqual([])
  })
})
