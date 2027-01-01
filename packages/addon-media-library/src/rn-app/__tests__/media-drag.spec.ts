// @vitest-environment jsdom
/**
 * Dragging a bar (planning#1571): the pages that hold one leave the finger to it (no back swipe, no
 * scroll), each keeps a way back that is not a swipe, and a finger the system takes away seeks nowhere
 * and holds nothing.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { MediaCastRemoteScreen } from '../MediaCastRemoteScreen.js'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { MediaPluginApp } from '../MediaPluginApp.js'
import { MediaCastSeekBar } from '../components/MediaCastSeekBar.js'
import { PlayerSeekBar } from '../MediaPlayerBars.js'
import { usePlayerGestures } from '../use-player-gestures.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'
import { viewLayout, windowSize } from './host-stubs/react-native.js'
import { declaredScreens } from './host-stubs/react-navigation-native-stack.js'
import { mountScreen } from './mount.js'

const volume = vi.hoisted(() => ({ level: 0.5 }))
vi.mock('../media-volume.js', () => ({
  volumeSwipeAvailable: () => true,
  readVolume: () => Promise.resolve(volume.level),
  writeVolume: () => undefined,
}))

const MOVIE = {
  id: 'm1',
  kind: 'movie',
  title: 'The Ash Lighthouse',
  addedAt: 1,
  durationMs: 6_000_000,
  playable: true,
  playPath: '/m/1',
  progress: null,
}
const SESSION = {
  sessionId: 's1',
  itemId: 'm1',
  deviceId: 1,
  userId: 'u1',
  state: 'playing',
  positionMs: 1_500_000,
  durationMs: 6_000_000,
  startedAt: 10,
  endedReason: null,
}

beforeEach(() => {
  viewLayout.height = 44
})
afterEach(() => {
  cleanup()
  viewLayout.height = 0
})

const bar = () => {
  const pan = fakeHost.panResponders.at(-1)
  return {
    pan,
    touch: (x: number) =>
      act(() => pan?.onPanResponderGrant?.({ nativeEvent: { locationX: x, locationY: 0 } })),
    drag: (dx: number) => act(() => pan?.onPanResponderMove?.({}, { dx, dy: 0 })),
    release: () => act(() => pan?.onPanResponderRelease?.({}, { dx: 0, dy: 0 })),
    lose: () => act(() => pan?.onPanResponderTerminate?.()),
  }
}

describe('the pages of the app', () => {
  it('the pages with a bar to drag have no back swipe; every other page keeps it', () => {
    resetFakeHost()
    render(createElement(MediaPluginApp, { appId: 'media', initialPath: '' }))
    const off = declaredScreens.filter((s) => s.options?.gestureEnabled === false)
    expect(off.map((s) => s.name)).toEqual(['Play', 'Cast', 'SubtitleLook'])
    expect(declaredScreens.length).toBeGreaterThan(5)
  })

  it.each([
    ['while it loads', () => new Promise(() => undefined)],
    ['when it cannot be read', () => Promise.reject(new Error('down'))],
    ['when the playback is gone', () => null],
    ['while it plays', () => SESSION],
  ])('the remote has the back button of the bar %s', async (_when, get) => {
    mountScreen(createElement(MediaCastRemoteScreen, { sessionId: 's1' }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaCast.get': get,
    })
    await act(() => new Promise((done) => setTimeout(done, 20)))
    expect(fakeHost.header?.form).toBe('inner')
  })

  it('the player has its own', async () => {
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': null,
    })
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    act(() => view.getByLabelText('Close the player').click())
    expect(fakeHost.navCalls.map((c) => c.method)).toContain('goBack')
  })
})

describe('the bar of the player', () => {
  const mount = () => {
    const seeks: number[] = []
    const held: boolean[] = []
    resetFakeHost()
    const view = render(
      createElement(PlayerSeekBar, {
        positionMs: 0,
        durationMs: windowSize.width * 1_000,
        onSeek: (ms) => seeks.push(ms),
        onScrubbing: (on) => held.push(on),
      }),
    )
    return { view, seeks, held }
  }

  it('never gives the finger up when asked, and seeks once at the release', () => {
    const { seeks, held } = mount()
    const { pan, touch, drag, release } = bar()
    expect(pan?.onPanResponderTerminationRequest?.()).toBe(false)
    touch(10)
    drag(100)
    expect(seeks).toEqual([])
    release()
    expect(seeks).toEqual([110_000])
    expect(held).toEqual([true, false])
  })

  it('a finger the system took seeks nowhere and lets the controls go', () => {
    const { seeks, held } = mount()
    const { touch, drag, lose } = bar()
    touch(10)
    drag(100)
    lose()
    expect(seeks).toEqual([])
    expect(held).toEqual([true, false])
  })

  it('so does a bar that leaves the screen under the finger', () => {
    const { view, seeks, held } = mount()
    bar().touch(10)
    view.unmount()
    expect(seeks).toEqual([])
    expect(held).toEqual([true, false])
  })
})

describe('the bar of the remote', () => {
  const mount = async (over: Record<string, unknown> = {}) => {
    const view = mountScreen(createElement(MediaCastRemoteScreen, { sessionId: 's1' }), {
      'auth.me': { id: 'u1' },
      'mediaLibrary.getItem': MOVIE,
      'mediaCast.get': { ...SESSION, ...over },
      'mediaCast.control': { ok: true },
    })
    await view.findByTestId('media-cast-remote')
    return view
  }
  const controls = () =>
    fakeHost.mutations.filter((m) => m.method === 'control').map((m) => m.input)
  const scroll = (view: Awaited<ReturnType<typeof mount>>) =>
    view.container.querySelector('[data-scroll]')?.getAttribute('data-scroll')

  it('is dragged to a place: one seek at the release, and the page does not scroll meanwhile', async () => {
    const view = await mount()
    const { touch, drag, release } = bar()
    expect(scroll(view)).toBe('on')
    touch(windowSize.width / 4)
    expect(scroll(view)).toBe('off')
    drag(windowSize.width / 4)
    expect(view.getByTestId('media-cast-position').textContent).toBe('50:00')
    expect(controls()).toEqual([])
    release()
    expect(scroll(view)).toBe('on')
    await waitFor(() =>
      expect(controls()).toEqual([{ sessionId: 's1', action: 'seek', positionMs: 3_000_000 }]),
    )
    // the place asked for stays shown until the TV reports again
    expect(view.getByTestId('media-cast-position').textContent).toBe('50:00')
  })

  it('a finger the system took sends nothing and gives the scroll back', async () => {
    const view = await mount()
    const { touch, drag, lose } = bar()
    touch(10)
    drag(200)
    lose()
    expect(scroll(view)).toBe('on')
    expect(view.getByTestId('media-cast-position').textContent).toBe('25:00')
    expect(controls()).toEqual([])
  })

  it('takes no drag while the TV did not say where it is', async () => {
    const view = await mount({ positionMs: null })
    expect(view.queryByTestId('media-cast-seek')).toBeNull()
  })
})

describe('the place asked of a TV', () => {
  const TV_LENGTH = windowSize.width * 10_000
  const mount = () => {
    resetFakeHost()
    vi.useFakeTimers()
    const element = (positionMs: number) =>
      createElement(MediaCastSeekBar, {
        positionMs,
        durationMs: TV_LENGTH,
        canSeek: true,
        ended: false,
        onSeek: () => undefined,
        onScrubbing: () => undefined,
      })
    const view = render(element(100_000))
    return {
      says: (positionMs: number) => view.rerender(element(positionMs)),
      shown: () => view.getByTestId('media-cast-position').textContent,
    }
  }
  const askFor = (ms: number): void => {
    bar().touch(ms / 10_000)
    bar().release()
  }
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stays shown through a report from before the TV obeyed, and goes with the one after', () => {
    const { says, shown } = mount()
    askFor(1_200_000)
    expect(shown()).toBe('20:00')
    says(102_000)
    expect(shown()).toBe('20:00')
    // the TV lands a little off, on a frame it can start from
    says(1_194_000)
    expect(shown()).toBe('19:54')
    says(1_196_000)
    expect(shown()).toBe('19:56')
  })

  it('a short step back is told apart too', () => {
    const { says, shown } = mount()
    askFor(90_000)
    says(101_000)
    expect(shown()).toBe('1:30')
    says(91_000)
    expect(shown()).toBe('1:31')
  })

  it('a TV that never obeys: the bar goes back to what it reports, each time it is asked', () => {
    const { says, shown } = mount()
    for (const place of [102_000, 108_000]) {
      askFor(1_200_000)
      act(() => {
        vi.advanceTimersByTime(4_000)
      })
      says(place)
      expect(shown()).toBe('20:00')
      act(() => {
        vi.advanceTimersByTime(1_500)
      })
      expect(shown()).toBe(place === 102_000 ? '1:42' : '1:48')
    }
  })
})

describe('the volume swipe over the picture', () => {
  it('a swipe the system took does not leave its bar on the picture', async () => {
    resetFakeHost()
    let level: number | null = null
    const Probe = () => {
      const g = usePlayerGestures({
        enabled: true,
        onSingle: () => undefined,
        onSeek: () => undefined,
        insets: { top: 0, right: 0, left: 0 },
        barHeight: 0,
        brightness: {
          enabled: false,
          begin: () => undefined,
          move: () => undefined,
          end: () => undefined,
        },
      })
      level = g.volume
      return createElement('div', {
        ref: () => g.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } }),
      })
    }
    render(createElement(Probe))
    const pan = fakeHost.panResponders.at(-1)
    act(() => pan?.onPanResponderGrant?.({ nativeEvent: { locationX: 390, locationY: 400 } }))
    await act(async () => pan?.onPanResponderMove?.({}, { dx: 0, dy: -100 }))
    act(() => pan?.onPanResponderMove?.({}, { dx: 0, dy: -120 }))
    expect(level).not.toBeNull()
    act(() => pan?.onPanResponderTerminate?.())
    expect(level).toBeNull()
  })
})
