// @vitest-environment jsdom
/**
 * The player on a computer (the web build in a wide window): the keyboard, the one bottom row with
 * the volume and full screen, the keys panel. A phone-sized window keeps the phone's player, and a
 * key typed into a field or under an open sheet is not the player's.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { CONTROLS_HIDE_MS, MediaPlayerScreen } from '../MediaPlayerScreen.js'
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

describe("keys that are not the player's", () => {
  it('Space on a focused button presses that button, not play/pause', async () => {
    const view = await mount()
    const button = view.getByTestId('media-player-keys')
    press(' ', button)
    expect(fakeHost.video?.paused).toBe(false)
    // any other key still reaches the player from there
    press('m', button)
    expect(fakeHost.video?.muted).toBe(true)
  })

  it("no key fires under a dialog that is not one of the player's own sheets", async () => {
    await mount()
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)
    try {
      press(' ')
      press('Escape')
      expect(fakeHost.video?.paused).toBe(false)
      expect(fakeHost.navCalls.some((call) => call.method === 'goBack')).toBe(false)
    } finally {
      dialog.remove()
    }
  })

  it('on the "cannot play" screen only Esc acts: it leaves', async () => {
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'e1' }), {
      ...HUB,
      'mediaLibrary.getItem': { ...EPISODE, file: { ...EPISODE.file, container: 'avi' } },
    })
    await view.findByTestId('media-cannot-try')
    press('s')
    press('?', document, true)
    expect(view.queryByTestId('media-subtitle-style-sheet')).toBeNull()
    expect(view.queryByTestId('media-keys-panel')).toBeNull()
    press('Escape')
    expect(fakeHost.navCalls.at(-1)?.method).toBe('goBack')
  })
})

describe('the controls on a computer', () => {
  it('have a seek thumb at rest and fade bands instead of a flat dim', async () => {
    const view = await mount()
    act(() => fakeHost.video?.onLoad?.({ duration: 6000, audioTracks: [], textTracks: [] }))
    expect(view.getByTestId('media-seek-thumb')).toBeTruthy()
    expect(view.getAllByTestId('media-player-fade').length).toBe(2)
  })

  it('come back and stay while the pointer moves, then fade', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      const view = await mount()
      const wait = (ms: number): void =>
        act(() => {
          vi.advanceTimersByTime(ms)
        })
      const move = (): void => {
        act(() => {
          fireEvent.pointerMove(document, { pointerType: 'mouse' })
        })
      }
      wait(CONTROLS_HIDE_MS - 500)
      move()
      wait(CONTROLS_HIDE_MS - 500)
      expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
      wait(1000)
      expect(view.queryByTestId('media-player-overlay')).toBeNull()
      move()
      expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a wide browser window that is touched, not pointed at (a tablet)', () => {
  const realMatchMedia = window.matchMedia
  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: realMatchMedia })
  })

  it('keeps the touch player: no keyboard, no volume slider, the lock', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: false, media: query }),
    })
    const view = await mount()
    press(' ')
    expect(fakeHost.video?.paused).toBe(false)
    expect(view.queryByTestId('media-player-volume')).toBeNull()
    fireEvent.click(view.getByTestId('media-player-more'))
    expect(view.getByTestId('media-more-lock')).toBeTruthy()
    expect(view.queryByTestId('media-player-fade')).toBeNull()
  })
})

describe('the web build in a phone-sized window', () => {
  it('keeps the phone player: no keyboard, no volume slider', async () => {
    windowSize.width = 390
    const view = await mount()
    press(' ')
    expect(fakeHost.video?.paused).toBe(false)
    expect(view.queryByTestId('media-player-volume')).toBeNull()
    fireEvent.click(view.getByTestId('media-player-more'))
    expect(view.getByTestId('media-more-lock')).toBeTruthy()
  })
})
