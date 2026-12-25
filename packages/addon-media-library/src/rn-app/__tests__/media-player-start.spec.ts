// @vitest-environment jsdom
/**
 * A film resumed at 10:03 whose file loads but does not come: the player reports 0 once before the jump
 * to the start lands, then nothing. That 0 is nobody's position. It is not written, not come back to and
 * not taken for a picture that runs, whatever ends the wait.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { appStateListeners } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

const LIMIT_MS = 30_000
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
const SAVED = {
  itemId: 'm1',
  positionMs: 603_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
}
const TV = {
  deviceId: 1,
  name: 'Living room TV',
  state: 'idle',
  busy: false,
  sessionId: null,
}

const pass = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
const load = (): void =>
  act(() =>
    fakeHost.video?.onLoad?.({
      duration: 6000,
      audioTracks: [],
      textTracks: [],
    }),
  )
const at = (seconds: number): void =>
  act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }))
const written = () => fakeHost.mutations.filter((m) => m.method === 'setProgress')
const waits = () => fakeHost.logs.filter((l) => l.message.startsWith('playback wait'))
/** What reaches the hub from this scope: the viewer ships `warn` and `error` only. */
const shipped = () => waits().filter((l) => l.level === 'warn' || l.level === 'error')

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const mount = async (startAtMs: number | null = null, hub: Record<string, unknown> = {}) => {
  const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1', startAtMs }), {
    'mediaLibrary.getItem': MOVIE,
    'mediaLibrary.getProgress': SAVED,
    ...hub,
  })
  await pass(10)
  expect(fakeHost.videosOpen).toBe(1)
  return view
}
type View = Awaited<ReturnType<typeof mount>>
const retry = async (view: View): Promise<void> => {
  fireEvent.click(view.getByTestId('media-cannot-retry'))
  await pass(10)
  expect(fakeHost.videosOpen).toBe(1)
}

describe('a file that loads, says 0 once and then nothing', () => {
  it.each([
    ['the saved position', null, 600_000],
    ['"Continue here"', 2_470_000, 2_470_000],
  ])('started from %s: given up, nothing is written and Retry goes there', async (_, asked, start) => {
    const view = await mount(asked)
    load()
    at(0)
    await pass(LIMIT_MS + 2_000)
    expect(view.getByTestId('media-cannot-play').textContent).toContain('taking too long')
    expect(written()).toEqual([])
    await retry(view)
    expect(fakeHost.video?.source?.startPosition).toBe(start)
    load()
    expect(fakeHost.seeks).toEqual([])
    view.unmount()
    expect(written()).toEqual([])
  })

  it('a player error in that state writes nothing, and Retry goes to the start', async () => {
    const view = await mount()
    load()
    at(0)
    act(() => fakeHost.video?.onError?.(new Error('network')))
    expect(written()).toEqual([])
    await retry(view)
    expect(fakeHost.video?.source?.startPosition).toBe(600_000)
  })

  it('so does an error before the file loaded', async () => {
    const view = await mount()
    act(() => fakeHost.video?.onError?.(new Error('network')))
    await retry(view)
    expect(fakeHost.video?.source?.startPosition).toBe(600_000)
    expect(written()).toEqual([])
  })

  it.each([
    ['leaving', (view: View) => view.unmount()],
    [
      'the background',
      () => act(() => [...appStateListeners].forEach((listener) => listener('background'))),
    ],
    ['a pause', (view: View) => fireEvent.click(view.getByTestId('media-player-toggle'))],
    ['the end of a file that never ran', () => act(() => fakeHost.video?.onEnd?.())],
  ])('%s writes nothing', async (_, leave) => {
    const view = await mount()
    load()
    at(0)
    leave(view)
    await pass(100)
    expect(fakeHost.mutations).toEqual([])
  })

  it('landing on the start writes nothing either; the first real step does', async () => {
    const view = await mount()
    load()
    at(0)
    at(600)
    expect(written()).toEqual([])
    at(600.5)
    view.unmount()
    await pass(10)
    expect(new Set(written().map((m) => m.input.positionMs))).toEqual(new Set([600_500]))
  })

  it('a TV is asked to start where the picture was to start', async () => {
    const view = await mount(null, {
      'auth.me': { id: 'u1' },
      'mediaCast.listTargets': [TV],
      'mediaCast.list': [],
      'mediaCast.start': { ok: false, reason: 'busy' },
    })
    load()
    at(0)
    fireEvent.click(view.getByTestId('media-player-cast'))
    await pass(50)
    fireEvent.click(view.getByText('Play on Living room TV'))
    await pass(50)
    const start = fakeHost.mutations.find((m) => m.method === 'start')
    expect(start?.input).toMatchObject({ positionMs: 600_000 })
  })

  it('a jump asked for before the file loaded does not move the start', async () => {
    const view = await mount()
    fireEvent.click(view.getByLabelText('Forward 10 seconds'))
    expect(fakeHost.seeks).toEqual([])
    load()
    at(600)
    at(600.5)
    expect(view.queryByTestId('media-player-waiting')).toBeNull()
  })
})

describe('a picture that ran', () => {
  it.each([
    ['leaving', (view: View) => view.unmount()],
    [
      'the background',
      () => act(() => [...appStateListeners].forEach((listener) => listener('background'))),
    ],
    ['a pause', (view: View) => fireEvent.click(view.getByTestId('media-player-toggle'))],
  ])('%s writes where it is, and that it stopped', async (_, leave) => {
    const view = await mount()
    load()
    at(600.5)
    at(603)
    leave(view)
    await pass(100)
    expect(written().at(-1)?.input).toMatchObject({ positionMs: 603_000, playing: false })
  })

  it('its end counts as watched', async () => {
    await mount()
    load()
    at(600.5)
    act(() => fakeHost.video?.onEnd?.())
    await pass(100)
    expect(fakeHost.mutations.map((m) => m.method)).toContain('markWatched')
  })
})

describe('a new source in mid-film', () => {
  it('Retry that stalls too still comes back to where the picture was', async () => {
    const view = await mount()
    load()
    at(600.5)
    at(601)
    act(() => fakeHost.video?.onError?.(new Error('network')))
    await pass(10)
    expect(written().at(-1)?.input).toMatchObject({ positionMs: 601_000 })
    const before = written().length
    await retry(view)
    load()
    at(0)
    await pass(LIMIT_MS + 2_000)
    await retry(view)
    expect(fakeHost.video?.source?.startPosition).toBe(601_000)
    expect(written().length).toBe(before)
  })
})

describe('a seek during a wait', () => {
  it('has its own 30 seconds, and the place left behind is not a picture that runs', async () => {
    const view = await mount()
    load()
    at(600.5)
    at(601)
    await pass(LIMIT_MS - 1_000)
    fireEvent.click(view.getByLabelText('Forward 10 seconds'))
    // the player still says where it was
    at(601)
    at(601.1)
    await pass(LIMIT_MS - 2_000)
    expect(view.queryByTestId('media-cannot-play')).toBeNull()
    expect(waits().some((l) => l.message === 'playback wait ended')).toBe(false)
    await pass(3_000)
    expect(view.getByTestId('media-cannot-play')).toBeTruthy()
    expect(waits().at(-1)?.data).toMatchObject({ positionMs: 611_000 })
    await retry(view)
    expect(fakeHost.video?.source?.startPosition).toBe(611_000)
  })
})

describe('what a wait leaves in the hub log', () => {
  it('an ordinary short one leaves nothing', async () => {
    await mount()
    await pass(1_500)
    load()
    at(600.5)
    expect(waits().map((l) => l.message)).toEqual(['playback wait started', 'playback wait ended'])
    expect(shipped()).toEqual([])
  })

  it('one that lasts is there while it lasts, and its end too', async () => {
    await mount()
    load()
    at(0)
    await pass(8_000)
    expect(shipped().map((l) => l.message)).toEqual(['playback wait lasts'])
    expect(shipped()[0]?.data).toMatchObject({
      itemId: 'm1',
      cause: 'open',
      loaded: true,
    })
    at(600.5)
    expect(shipped().map((l) => l.message)).toEqual(['playback wait lasts', 'playback wait ended'])
    expect(shipped()[1]?.data).toMatchObject({ by: 'running', cause: 'open' })
  })

  it('one the person closed is there, short as it was', async () => {
    const view = await mount()
    await pass(2_000)
    view.unmount()
    expect(shipped().map((l) => l.message)).toEqual(['playback wait ended'])
    expect(shipped()[0]?.data).toMatchObject({
      by: 'rest',
      cause: 'open',
      loaded: false,
    })
  })

  it.each([
    ['open', false, () => undefined],
    ['open', true, () => (load(), at(0))],
    ['stalled', true, () => (load(), at(600.5))],
    [
      'buffering',
      true,
      () => (load(), at(600.5), act(() => fakeHost.video?.onBuffer?.({ isBuffering: true }))),
    ],
  ])('a given up one says why: %s, loaded %s', async (cause, loaded, play) => {
    await mount()
    play()
    await pass(LIMIT_MS + 2_500)
    expect(shipped().at(-1)).toMatchObject({
      message: 'playback wait given up',
      data: { cause, loaded },
    })
  })
})
