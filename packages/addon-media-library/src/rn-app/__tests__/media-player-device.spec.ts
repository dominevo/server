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
import { appStateListeners, viewLayout, windowSize } from './host-stubs/react-native.js'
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
  // The picture's own responder is made before any bar drawn over it.
  const gesture = fakeHost.panResponders[0]
  await act(async () => {
    gesture?.onPanResponderGrant?.({
      nativeEvent: { locationX: windowSize.width / 2, locationY: 10 },
    })
    gesture?.onPanResponderMove?.({}, { dx, dy: 0 })
    gesture?.onPanResponderRelease?.({}, { dx, dy: 0 })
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
    await waitFor(() => expect(mediaDevice.writes).toEqual([1]))
    expect(view.getByTestId('media-player-pill')).toBeTruthy()
    act(() => appStateListeners.forEach((listener) => listener('active')))
    expect(mediaDevice.writes).toEqual([1, 1])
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

  it('leaving stops listening', async () => {
    const view = await player()
    view.unmount()
    expect(mediaDevice.listeners.size).toBe(0)
  })
})
