// @vitest-environment jsdom
/**
 * A finger held on the picture, on the screen (planning#1810): while it is held nothing starts the
 * next episode by itself and the end of the file waits for the finger; a hold forward stops short
 * of the credits; a picture that fails under the finger ends the hold, and Retry shows the controls;
 * the names under the picture open everything about the title, for a finger and a screen reader.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { CONTROLS_HIDE_MS, MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { DOUBLE_TAP_MS, HOLD_DELAY_MS } from '../media-player-gestures.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { accessibilityAction, viewLayout } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

const FILE = { container: 'mp4', sizeBytes: 1, durationMs: 1_000_000, probed: true, streams: [] }
const MOVIE = {
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  durationMs: 1_000_000,
  progress: null,
  file: FILE,
}
const EPISODE = {
  ...MOVIE,
  id: 'e1',
  kind: 'episode',
  title: 'A Door Left Open',
  seriesId: 'sr',
  seasonNumber: 2,
  episodeNumber: 1,
}
const SECOND = { ...EPISODE, id: 'e2', episodeNumber: 2, title: 'Second' }
const CREDITS = { intro: null, credits: { startSec: 900 } }

/** A clock the spec moves; it also runs by itself so the queries and `waitFor` still settle. */
const fakeClock = (): void => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  })
}
const pass = (ms: number): void =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })
const at = (seconds: number): void =>
  act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }))

const mount = async (item: typeof MOVIE & { readonly markers?: typeof CREDITS }) => {
  const view = mountScreen(createElement(MediaPlayerScreen, { itemId: item.id }), {
    'mediaLibrary.getProgress': null,
    'mediaLibrary.listEpisodes': [EPISODE, SECOND],
    'mediaLibrary.listSeasons': [],
    'mediaLibrary.getItem': item,
  })
  await waitFor(() => expect(fakeHost.video).not.toBeNull())
  act(() => fakeHost.video?.onLoad?.({ duration: 1000, audioTracks: [], textTracks: [] }))
  at(0.5)
  // the touch layer of the picture is the first recogniser the screen asks for
  const pan = fakeHost.panResponders[0]
  return Object.assign(view, {
    down: (x: number, y = 200): void =>
      act(() => pan?.onPanResponderGrant?.({ nativeEvent: { locationX: x, locationY: y } })),
    up: (): void => act(() => pan?.onPanResponderRelease?.({}, { dx: 0, dy: 0 })),
    taken: (): void => act(() => pan?.onPanResponderTerminate?.()),
  })
}
const replaced = (): boolean => fakeHost.navCalls.some((call) => call.method === 'replace')
const marked = (): boolean => fakeHost.mutations.some((m) => m.method === 'markWatched')
const toSecond = { method: 'replace', args: ['Play', { id: 'e2' }] }

beforeEach(() => {
  // the touch layer is measured: a side third exists
  viewLayout.height = 844
})
afterEach(() => {
  cleanup()
  viewLayout.height = 0
  vi.useRealTimers()
})

describe('a finger held while the next episode is about to start', () => {
  it('going back in the countdown keeps this episode: nothing starts under the finger', async () => {
    fakeClock()
    const view = await mount({ ...EPISODE, markers: CREDITS })
    at(905)
    view.down(60)
    pass(HOLD_DELAY_MS + 2_000)
    expect(view.queryByTestId('media-player-hold')).not.toBeNull()
    // the film runs on under the finger, past the moment the next one would start
    at(925)
    expect(replaced()).toBe(false)
    view.up()
    expect(fakeHost.seeks.at(-1)).toBe(875)
    at(875.5)
    pass(50)
    expect(replaced()).toBe(false)
    expect(marked()).toBe(false)
  })

  it('a finger the system takes leaves the film where it is, and the next one starts', async () => {
    fakeClock()
    const view = await mount({ ...EPISODE, markers: CREDITS })
    at(905)
    view.down(60)
    pass(HOLD_DELAY_MS + 2_000)
    at(925)
    expect(replaced()).toBe(false)
    const sought = fakeHost.seeks.length
    view.taken()
    await waitFor(() => expect(fakeHost.navCalls).toContainEqual(toSecond))
    expect(fakeHost.seeks.length).toBe(sought)
  })

  it('a hold forward stops short of the credits and starts nothing', async () => {
    fakeClock()
    const view = await mount({ ...EPISODE, markers: CREDITS })
    at(880)
    view.down(330)
    pass(HOLD_DELAY_MS + 5_000)
    view.up()
    expect(fakeHost.seeks.at(-1)).toBe(890)
    pass(50)
    expect(replaced()).toBe(false)
  })
})

describe('the end of the file under a held finger', () => {
  it('is not the end when the finger goes back: the film goes on from there, not watched', async () => {
    fakeClock()
    const view = await mount(EPISODE)
    at(990)
    view.down(60)
    pass(HOLD_DELAY_MS + 2_000)
    act(() => fakeHost.video?.onEnd?.())
    pass(50)
    expect(marked()).toBe(false)
    expect(replaced()).toBe(false)
    view.up()
    expect(fakeHost.seeks.at(-1)).toBe(960)
    pass(50)
    expect(fakeHost.video?.paused).toBe(false)
    expect(marked()).toBe(false)
    expect(replaced()).toBe(false)
    // the end that comes afterwards is the end
    at(999)
    act(() => fakeHost.video?.onEnd?.())
    await waitFor(() => expect(fakeHost.navCalls).toContainEqual(toSecond))
    expect(marked()).toBe(true)
  })

  it('is the end under a finger that holds forward: the hold is over and nothing is sought', async () => {
    fakeClock()
    const view = await mount(EPISODE)
    at(985)
    view.down(330)
    pass(HOLD_DELAY_MS + 2_000)
    const sought = fakeHost.seeks.length
    act(() => fakeHost.video?.onEnd?.())
    await waitFor(() => expect(fakeHost.navCalls).toContainEqual(toSecond))
    expect(marked()).toBe(true)
    expect(view.queryByTestId('media-player-hold')).toBeNull()
    view.up()
    expect(fakeHost.seeks.length).toBe(sought)
  })
})

describe('a picture that fails under a held finger', () => {
  it('ends the hold, and Retry comes back with the controls', async () => {
    fakeClock()
    const view = await mount(MOVIE)
    // time passes while the picture plays: a player that reports no new place is waiting
    for (let second = 300; second < 300 + CONTROLS_HIDE_MS / 500 + 1; second += 1) {
      at(second)
      pass(500)
    }
    expect(view.queryByTestId('media-player-overlay')).toBeNull()
    view.down(330)
    pass(HOLD_DELAY_MS + 2_000)
    expect(view.queryByTestId('media-player-hold-bar')).not.toBeNull()
    act(() => fakeHost.video?.onError?.(new Error('decode')))
    // the page that says so took the picture's place: the finger's release is told to nobody
    fireEvent.click(await view.findByTestId('media-cannot-retry', undefined, { timeout: 4_000 }))
    await waitFor(() => expect(view.queryByTestId('media-cannot-retry')).toBeNull())
    act(() => fakeHost.video?.onLoad?.({ duration: 1000, audioTracks: [], textTracks: [] }))
    at(300.5)
    at(301)
    expect(view.queryByTestId('media-player-hold-bar')).toBeNull()
    expect(view.queryByTestId('media-player-hold')).toBeNull()
    expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
    // no clock of the hold is left: the place does not move by itself afterwards
    const sought = fakeHost.seeks.length
    pass(3_000)
    expect(view.queryByTestId('media-player-hold')).toBeNull()
    expect(fakeHost.seeks.length).toBe(sought)
  })
})

describe('the names under the picture', () => {
  it('open everything about the title at a tap, and the picture goes on', async () => {
    fakeClock()
    const view = await mount(EPISODE)
    view.down(195, 420)
    view.up()
    pass(DOUBLE_TAP_MS + 20)
    await view.findByTestId('media-episode-sheet')
    expect(fakeHost.video?.paused).toBe(false)
  })

  it('are a button that works for a screen reader: pressed in a browser, activated on a phone', async () => {
    const view = await mount(EPISODE)
    const button = await view.findByRole('button', { name: 'Episode details' })
    fireEvent.click(button)
    await view.findByTestId('media-episode-sheet')
    view.unmount()
    const again = await mount(EPISODE)
    accessibilityAction(await again.findByRole('button', { name: 'Episode details' }), 'activate')
    await again.findByTestId('media-episode-sheet')
  })
})
