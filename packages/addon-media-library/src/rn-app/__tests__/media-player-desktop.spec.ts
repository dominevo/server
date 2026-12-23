// @vitest-environment jsdom
/**
 * The player on a computer (the web build in a wide window): the keyboard, the one bottom row with
 * the volume and full screen, the keys panel. A phone-sized window keeps the phone's player, and a
 * key typed into a field or under an open sheet is not the player's.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { Platform, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

const EPISODE = {
  id: 'e1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  progress: null,
  file: {
    container: 'mp4',
    sizeBytes: 1,
    durationMs: 6_000_000,
    probed: true,
    streams: [],
  },
}
// A page on another origin than the hub plays from a signed link.
const HUB = {
  'mediaLibrary.getItem': EPISODE,
  'mediaLibrary.getProgress': null,
  'mediaLibrary.getPlaybackLinks': {
    video: '/l/1',
    subtitles: {},
    expiresAt: Date.now() + 3_600_000,
  },
}

const requestFullscreen = vi.fn(() => Promise.resolve())

beforeEach(() => {
  Platform.OS = 'web'
  windowSize.width = 1440
  windowSize.height = 900
  requestFullscreen.mockClear()
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: requestFullscreen,
  })
})
afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  windowSize.width = 390
  windowSize.height = 844
})

const mount = async () => {
  const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'e1' }), HUB)
  await waitFor(() => expect(fakeHost.video).not.toBeNull())
  return view
}
const press = (key: string, target: Element | Document = document, shiftKey = false): void => {
  act(() => {
    fireEvent.keyDown(target, { key, shiftKey })
  })
}

describe('the player on a computer', () => {
  it('Space pauses and resumes', async () => {
    await mount()
    expect(fakeHost.video?.paused).toBe(false)
    press(' ')
    expect(fakeHost.video?.paused).toBe(true)
    press(' ')
    expect(fakeHost.video?.paused).toBe(false)
  })

  it('the arrows change the volume and M takes the sound away', async () => {
    await mount()
    expect(fakeHost.video?.volume).toBe(1)
    press('ArrowDown')
    press('ArrowDown')
    expect(fakeHost.video?.volume).toBe(0.8)
    press('m')
    expect(fakeHost.video?.muted).toBe(true)
    press('ArrowUp')
    expect(fakeHost.video?.muted).toBe(false)
    expect(fakeHost.video?.volume).toBe(0.9)
  })

  it('F and the button fill the screen', async () => {
    const view = await mount()
    press('f')
    expect(requestFullscreen).toHaveBeenCalledTimes(1)
    fireEvent.click(view.getByTestId('media-player-fullscreen'))
    expect(requestFullscreen).toHaveBeenCalledTimes(2)
  })

  it('Esc leaves the player', async () => {
    await mount()
    press('Escape')
    expect(fakeHost.navCalls.at(-1)?.method).toBe('goBack')
  })

  it("a key typed into a text field is not the player's", async () => {
    await mount()
    const field = document.createElement('input')
    document.body.appendChild(field)
    press(' ', field)
    press('f', field)
    expect(fakeHost.video?.paused).toBe(false)
    expect(requestFullscreen).not.toHaveBeenCalled()
    field.remove()
  })

  it('no key fires under an open sheet', async () => {
    const view = await mount()
    fireEvent.click(view.getByTestId('media-player-sleep'))
    await view.findByTestId('media-sleep-sheet')
    press(' ')
    press('Escape')
    expect(fakeHost.video?.paused).toBe(false)
    expect(fakeHost.navCalls.some((call) => call.method === 'goBack')).toBe(false)
  })

  it('has the volume in the bottom row, no lock, and a keys panel that Esc closes first', async () => {
    const view = await mount()
    expect(view.getByTestId('media-player-volume')).toBeTruthy()
    expect(view.queryByTestId('media-player-lock')).toBeNull()
    fireEvent.click(view.getByTestId('media-player-keys'))
    expect(view.getByText('Forward and back 1 minute')).toBeTruthy()
    press('Escape')
    expect(view.queryByTestId('media-keys-panel')).toBeNull()
    expect(fakeHost.navCalls.some((call) => call.method === 'goBack')).toBe(false)
  })
})

describe('the web build in a phone-sized window', () => {
  it('keeps the phone player: no keyboard, no volume slider', async () => {
    windowSize.width = 390
    const view = await mount()
    press(' ')
    expect(fakeHost.video?.paused).toBe(false)
    expect(view.queryByTestId('media-player-volume')).toBeNull()
    expect(view.getByTestId('media-player-lock')).toBeTruthy()
  })
})
