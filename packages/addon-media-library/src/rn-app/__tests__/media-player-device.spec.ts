// @vitest-environment jsdom
/**
 * The player against the phone: a brightness swipe writes the screen and leaving puts it back;
 * headphones taken off pause, and only that pause is undone when headphones come back.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { mediaDevice } from './host-stubs/dominevo-media-device.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { AppState, appStateListeners, viewLayout, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

const MOVIE = {
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  durationMs: 6_000_000,
  progress: null,
}

beforeEach(() => {
  mediaDevice.reset()
  viewLayout.height = 400
  AppState.currentState = 'active'
})
afterEach(() => {
  cleanup()
  viewLayout.height = 0
  vi.useRealTimers()
})

async function player() {
  const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
    'mediaLibrary.getItem': MOVIE,
    'mediaLibrary.getProgress': null,
  })
  await waitFor(() => expect(fakeHost.video).not.toBeNull())
  // The device module is loaded on demand: its listener is the sign it arrived.
  await waitFor(() => expect(mediaDevice.listeners.size).toBe(1))
  return view
}

/** A sideways drag from the top centre, over the whole gesture surface. */
async function dragBrightness(dx: number): Promise<void> {
  await drag({ x: windowSize.width / 2, y: 10, dx, dy: 0 })
}

/** A finger on the picture's own surface, from where it lands to where it lets go. */
async function drag({ x, y, dx, dy }: { x: number; y: number; dx: number; dy: number }) {
  // The picture's own responder is made before any bar drawn over it.
  const gesture = fakeHost.panResponders[0]
  await act(async () => {
    gesture?.onPanResponderGrant?.({ nativeEvent: { locationX: x, locationY: y } })
    gesture?.onPanResponderMove?.({}, { dx, dy })
    // The level is read when a swipe starts: the finger is still moving when it answers.
    await new Promise((done) => setTimeout(done, 0))
    gesture?.onPanResponderMove?.({}, { dx, dy })
    gesture?.onPanResponderRelease?.({}, { dx, dy })
    await Promise.resolve()
  })
}

const noisy = (): void => act(() => fakeHost.video?.onAudioBecomingNoisy?.())
const connect = (): void => act(() => mediaDevice.connect())
const paused = (): boolean | undefined => fakeHost.video?.paused

describe('the brightness swipe', () => {
  it('writes the screen, writes it again on return, and puts it back on leaving', async () => {
    const view = await player()
    await dragBrightness(windowSize.width)
    await waitFor(() => expect(mediaDevice.writes.at(-1)).toBe(1))
    expect(view.getByTestId('media-player-pill')).toBeTruthy()
    const written = [...mediaDevice.writes]
    act(() => appStateListeners.forEach((listener) => listener('active')))
    expect(mediaDevice.writes).toEqual([...written, 1])
    view.unmount()
    await waitFor(() => expect(mediaDevice.restores).toBe(1))
  })

  it('leaving without having touched it restores nothing', async () => {
    const view = await player()
    view.unmount()
    await new Promise((done) => setTimeout(done, 10))
    expect(mediaDevice.restores).toBe(0)
  })
})

describe('a page opened over the player', () => {
  it('stops the picture, which waits for the person when they are back', async () => {
    const view = await player()
    expect(paused()).toBe(false)
    fakeHost.focused = false
    act(() => view.again())
    await waitFor(() => expect(paused()).toBe(true))
    fakeHost.focused = true
    act(() => view.again())
    expect(paused()).toBe(true)
  })

  it('headphones put back under it start nothing', async () => {
    const view = await player()
    noisy()
    fakeHost.focused = false
    act(() => view.again())
    connect()
    expect(paused()).toBe(true)
  })
})

describe('headphones', () => {
  it('taken off they pause, put back they play again', async () => {
    const view = await player()
    noisy()
    noisy()
    expect(paused()).toBe(true)
    expect(view.getByText('Headphones disconnected: paused')).toBeTruthy()
    connect()
    connect()
    expect(paused()).toBe(false)
    expect(view.getByText('Headphones connected: playing')).toBeTruthy()
  })

  it('a pause of the person’s is never undone', async () => {
    const view = await player()
    fireEvent.click(view.getByTestId('media-player-toggle'))
    noisy()
    connect()
    expect(paused()).toBe(true)
    expect(view.queryByTestId('media-player-pill')).toBeNull()
  })

  it('play and pause pressed in between forget the disconnection', async () => {
    const view = await player()
    noisy()
    fireEvent.click(view.getByTestId('media-player-toggle'))
    fireEvent.click(view.getByTestId('media-player-toggle'))
    connect()
    expect(paused()).toBe(true)
  })

  it('an output the module says is gone pauses like the noisy event, and comes back', async () => {
    const view = await player()
    act(() => mediaDevice.disconnect('wired'))
    expect(paused()).toBe(true)
    expect(view.getByText('Headphones disconnected: paused')).toBeTruthy()
    act(() => mediaDevice.connect('wired'))
    expect(paused()).toBe(false)
  })

  it('both events of one disconnection make one pause and one memory', async () => {
    const view = await player()
    noisy()
    act(() => mediaDevice.disconnect())
    expect(view.getAllByTestId('media-player-pill')).toHaveLength(1)
    connect()
    expect(paused()).toBe(false)
  })

  it('an output that is neither wired nor bluetooth starts nothing', async () => {
    await player()
    noisy()
    act(() => mediaDevice.connect('other'))
    expect(paused()).toBe(true)
    connect()
    expect(paused()).toBe(false)
  })

  it('with the app away nothing plays, neither then nor on return', async () => {
    await player()
    noisy()
    AppState.currentState = 'background'
    connect()
    expect(paused()).toBe(true)
    AppState.currentState = 'active'
    connect()
    expect(paused()).toBe(true)
  })

  it('a disconnection while away pauses and is not remembered as the cause', async () => {
    await player()
    AppState.currentState = 'background'
    noisy()
    expect(paused()).toBe(true)
    AppState.currentState = 'active'
    connect()
    expect(paused()).toBe(true)
  })

  it('in picture in picture the app is not away: it pauses and resumes', async () => {
    await player()
    act(() => fakeHost.video?.onPictureInPictureStatusChanged?.({ isActive: true }))
    AppState.currentState = 'background'
    noisy()
    connect()
    expect(paused()).toBe(false)
  })

  it('leaving stops listening', async () => {
    const view = await player()
    view.unmount()
    expect(mediaDevice.listeners.size).toBe(0)
  })
})

describe('the top bar over the brightness zone', () => {
  /** A picture that runs: nothing is waited for, so the controls can be put away. */
  const running = async () => {
    const view = await player()
    act(() => fakeHost.video?.onLoad?.({ duration: 6000, audioTracks: [], textTracks: [] }))
    act(() => fakeHost.video?.onProgress?.({ currentTime: 1 }))
    act(() => fakeHost.video?.onProgress?.({ currentTime: 2 }))
    return view
  }

  const tap = async (y: number): Promise<void> => {
    await drag({ x: windowSize.width / 2, y, dx: 0, dy: 0 })
    // longer than the wait for a second tap
    await act(() => new Promise((done) => setTimeout(done, 400)))
  }

  it('a tap on the title or the blank bar does nothing, one below it still toggles', async () => {
    const view = await running()
    await tap(20)
    expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
    await tap(200)
    expect(view.queryByTestId('media-player-overlay')).toBeNull()
    // the bar is gone: the same place is the picture again
    await tap(20)
    expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
  })

  it('a vertical drag on the bar is not the volume', async () => {
    const view = await player()
    await drag({ x: windowSize.width - 5, y: 20, dx: 0, dy: 60 })
    expect(view.queryByTestId('media-player-volume')).toBeNull()
    await drag({ x: windowSize.width - 5, y: 200, dx: 0, dy: 60 })
    expect(view.queryByTestId('media-player-volume')).not.toBeNull()
  })
})
