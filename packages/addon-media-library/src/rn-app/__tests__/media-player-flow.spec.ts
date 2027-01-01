// @vitest-environment jsdom
/**
 * The player's decisions that a table cannot make: a file listed as never playing can still be
 * tried; a TV is asked to start where the title really is, never at a zero nobody measured; the
 * sleep timer follows the person to the next episode and fires once; the controls stay while a
 * slider is held.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { CONTROLS_HIDE_MS, MediaPlayerScreen } from '../MediaPlayerScreen.js'
import { sleepHold } from '../media-sleep-hold.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const stream = (kind: string, codec: string) => ({
  index: 0,
  kind,
  codec,
  profile: null,
  language: null,
  channels: null,
  bitDepth: null,
  hdr: null,
  width: null,
  height: null,
  isDefault: false,
  isForced: false,
})
const file = (container: string) => ({
  container,
  sizeBytes: 1,
  durationMs: 6_000_000,
  probed: true,
  streams: [stream('video', 'h264'), stream('audio', 'aac')],
})
const MOVIE = {
  id: 'm1',
  kind: 'movie',
  title: 'The Long Harbour',
  addedAt: 1,
  playable: true,
  playPath: '/m/1',
  durationMs: 6_000_000,
  progress: null,
  file: file('mp4'),
}
const EPISODE = {
  ...MOVIE,
  id: 'e1',
  kind: 'episode',
  seriesId: 'sr',
  seasonNumber: 1,
  episodeNumber: 1,
}
const SECOND = { ...EPISODE, id: 'e2', episodeNumber: 2, title: 'Second' }
const SAVED = {
  itemId: 'm1',
  positionMs: 603_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
}
const TV = { deviceId: 1, name: 'Living room TV', state: 'idle', busy: false, sessionId: null }
const STARTED = {
  ok: true,
  session: {
    sessionId: 's1',
    itemId: 'm1',
    deviceId: 1,
    userId: 'u1',
    state: 'loading',
    positionMs: null,
    durationMs: null,
    startedAt: 1,
    endedReason: null,
  },
}
const CAST = {
  'auth.me': { id: 'u1' },
  'mediaCast.listTargets': [TV],
  'mediaCast.list': [],
  'mediaCast.start': STARTED,
}
const starts = () => fakeHost.mutations.filter((m) => m.method === 'start').map((m) => m.input)
const load = (seconds: number): void =>
  act(() => fakeHost.video?.onLoad?.({ duration: seconds, audioTracks: [], textTracks: [] }))
const at = (seconds: number): void =>
  act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }))
/** The picture goes on from where it was asked to start, then is at `seconds`. */
const plays = (seconds: number, from: number): void => {
  at(from + 0.5)
  at(seconds)
}
/** Where the file itself is asked to start, in ms: nothing is opened at the top and jumped away from. */
const startedAt = (): number | undefined => fakeHost.video?.source?.startPosition
/** A clock the spec moves; it also runs by itself so the queries and `waitFor` still settle. */
const fakeClock = (): void => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
}
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 20))

describe('a file listed as never playing on this device (the stand-in host is an iPhone)', () => {
  const mount = (hub: Record<string, unknown> = {}) =>
    mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': { ...MOVIE, file: file('mkv') },
      'mediaLibrary.getProgress': null,
      ...hub,
    })

  it('can be tried anyway: the picture is opened only when the person asks', async () => {
    const view = mount()
    const tryIt = await view.findByTestId('media-cannot-try')
    expect(tryIt.textContent).toBe('Try anyway')
    expect(fakeHost.videoSources).toEqual([])
    fireEvent.click(tryIt)
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    expect(view.queryByTestId('media-cannot-try')).toBeNull()
  })

  it('offers the TV beside "Try anyway" when the hub can play on one', async () => {
    const view = mount(CAST)
    await view.findByTestId('media-cannot-try')
    expect(await view.findByTestId('media-cannot-cast')).toBeTruthy()
  })

  it('a try that really fails says so, with Retry and no second "Try anyway"', async () => {
    const view = mount()
    fireEvent.click(await view.findByTestId('media-cannot-try'))
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    act(() => fakeHost.video?.onError?.(new Error('decode')))
    expect(await view.findByTestId('media-cannot-retry')).toBeTruthy()
    expect(view.queryByTestId('media-cannot-try')).toBeNull()
  })
})

describe('where a TV is asked to start from the player', () => {
  const mount = (hub: Record<string, unknown>) =>
    mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': MOVIE,
      ...CAST,
      ...hub,
    })
  const castTo = async (view: ReturnType<typeof mount>): Promise<void> => {
    fireEvent.click(await view.findByTestId('media-player-cast'))
    fireEvent.click(await view.findByText('Play on Living room TV'))
  }

  it('the saved position while the picture has not loaded yet, never zero', async () => {
    const view = mount({ 'mediaLibrary.getProgress': SAVED })
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    await castTo(view)
    await waitFor(() => expect(starts().length).toBe(1))
    expect(starts()[0]).toEqual({ itemId: 'm1', deviceId: 1, positionMs: 600_000 })
  })

  it('where the picture is once it runs, read when the TV is chosen and not when the sheet opened', async () => {
    const view = mount({ 'mediaLibrary.getProgress': SAVED })
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    load(6000)
    fireEvent.click(await view.findByTestId('media-player-cast'))
    await view.findByText('Play on Living room TV')
    plays(1234, 600)
    fireEvent.click(view.getByText('Play on Living room TV'))
    await waitFor(() => expect(starts().length).toBe(1))
    expect(starts()[0]).toEqual({ itemId: 'm1', deviceId: 1, positionMs: 1_234_000 })
  })

  it('nothing is started while the saved position has not answered', async () => {
    const view = mount({ 'mediaLibrary.getProgress': () => new Promise(() => undefined) })
    fireEvent.click(await view.findByTestId('media-player-cast'))
    expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
    fireEvent.click(view.getByTestId('media-cast-start'))
    await settle()
    expect(starts()).toEqual([])
  })

  it('"from the beginning" is a known zero: it starts there', async () => {
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1', startAtMs: 0 }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': SAVED,
      ...CAST,
    })
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    await castTo(view)
    await waitFor(() => expect(starts().length).toBe(1))
    expect(starts()[0]).toEqual({ itemId: 'm1', deviceId: 1, positionMs: 0 })
  })
})

describe('the picture and the saved position', () => {
  const mount = (hub: Record<string, unknown>) =>
    mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': MOVIE,
      ...hub,
    })

  it('the picture waits for the saved position: no file is opened before it answered', async () => {
    let answer: (saved: unknown) => void = () => undefined
    mount({
      'mediaLibrary.getProgress': () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    })
    await settle()
    await settle()
    expect(fakeHost.videoSources).toEqual([])
    await act(async () => answer(SAVED))
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    load(6000)
    expect(startedAt()).toBe(600_000)
    expect(fakeHost.seeks).toEqual([])
  })

  it('Retry after a failure in mid-film comes back to where the picture was, not to the start', async () => {
    const view = mount({ 'mediaLibrary.getProgress': null })
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    load(6000)
    plays(1234, 0)
    act(() => fakeHost.video?.onError?.(new Error('network')))
    fireEvent.click(await view.findByTestId('media-cannot-retry'))
    await waitFor(() => expect(view.queryByTestId('media-cannot-retry')).toBeNull())
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    load(6000)
    expect(startedAt()).toBe(1_234_000)
    expect(fakeHost.seeks).toEqual([])
  })
})

describe('a saved position the hub could not read', () => {
  const LEFT = { ...SAVED, positionMs: 4_203_000 }
  const refuse = () => Promise.reject(new Error('down'))
  const mount = (progress: unknown) =>
    mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': progress,
    })
  const written = () => fakeHost.mutations.filter((m) => m.method === 'setProgress')

  it('opens no picture and writes nothing, also when the person leaves', async () => {
    const view = mount(refuse)
    expect((await view.findByTestId('media-cannot-play')).textContent).toContain(
      'Could not read where you left off',
    )
    // a picture opened at the top would report its own seconds over the saved ones
    load(6000)
    at(12)
    act(() => fakeHost.video?.onEnd?.())
    view.unmount()
    await settle()
    expect(fakeHost.videoSources).toEqual([])
    expect(fakeHost.mutations).toEqual([])
  })

  it('Retry reads it again and starts where the film was left', async () => {
    const view = mount(refuse)
    const retry = await view.findByTestId('media-cannot-retry')
    fakeHost.hub['mediaLibrary.getProgress'] = LEFT
    fireEvent.click(retry)
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    load(6000)
    expect(startedAt()).toBe(4_200_000)
    expect(fakeHost.seeks).toEqual([])
    at(4200.5)
    await waitFor(() => expect(written()[0]?.input).toMatchObject({ positionMs: 4_200_500 }))
  })

  it('a Retry that fails too says so again', async () => {
    const view = mount(refuse)
    fireEvent.click(await view.findByTestId('media-cannot-retry'))
    await settle()
    expect(await view.findByTestId('media-cannot-retry')).toBeTruthy()
    expect(fakeHost.videoSources).toEqual([])
  })

  it('plays from the start only when the person asks to start over', async () => {
    const view = mount(refuse)
    fireEvent.click(await view.findByTestId('media-cannot-start-over'))
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    load(6000)
    expect(startedAt()).toBeUndefined()
    expect(fakeHost.seeks).toEqual([])
    plays(30, 0)
    await waitFor(() => expect(written()[0]?.input).toMatchObject({ positionMs: 30_000 }))
  })

  it('"never begun" is an answer: the film starts, with nothing to ask', async () => {
    const view = mount(null)
    await waitFor(() => expect(fakeHost.videoSources.length).toBe(1))
    expect(view.queryByTestId('media-cannot-play')).toBeNull()
    load(6000)
    expect(startedAt()).toBeUndefined()
    expect(fakeHost.seeks).toEqual([])
  })
})

describe('the sleep timer', () => {
  const mount = async (fake = false) => {
    if (fake) fakeClock()
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'e1' }), {
      'mediaLibrary.getItem': EPISODE,
      'mediaLibrary.getProgress': null,
      'mediaLibrary.listEpisodes': [EPISODE, SECOND],
    })
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    load(1000)
    return view
  }
  const choose = async (view: Awaited<ReturnType<typeof mount>>, choice: string): Promise<void> => {
    fireEvent.click(await view.findByTestId('media-player-more'))
    fireEvent.click(await view.findByTestId('media-more-sleep'))
    fireEvent.click(await view.findByTestId(`media-sleep-${choice}`))
  }

  it('"in 30 minutes" goes with the person to the next episode', async () => {
    const view = await mount()
    await choose(view, '30')
    plays(995, 0)
    fireEvent.click(await view.findByTestId('media-player-next'))
    await waitFor(() =>
      expect(fakeHost.navCalls).toContainEqual({ method: 'replace', args: ['Play', { id: 'e2' }] }),
    )
    expect(sleepHold.get()).toMatchObject({ itemId: 'e2', timer: { kind: 'at' } })
  })

  it('"at the end of this episode" counts nothing down to the next one and does not follow', async () => {
    const view = await mount()
    plays(995, 0)
    expect((await view.findByTestId('media-next-card')).textContent).toMatch(
      /Next episode in \d+ s/,
    )
    await choose(view, 'end')
    await waitFor(() =>
      expect(view.getByTestId('media-next-card').textContent).not.toMatch(/in \d+ s/),
    )
    act(() => fakeHost.video?.onEnd?.())
    await settle()
    expect(fakeHost.navCalls.some((c) => c.method === 'replace')).toBe(false)
    expect(sleepHold.get().timer.kind).not.toBe('at')
  })

  it('pauses the picture once when the time is up', async () => {
    const view = await mount(true)
    await choose(view, '30')
    act(() => {
      vi.advanceTimersByTime(31 * 60_000)
    })
    expect(fakeHost.video?.paused).toBe(true)
    // resumed: the timer is spent, the picture keeps playing
    fireEvent.click(view.getByTestId('media-player-toggle'))
    at(10)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(fakeHost.video?.paused).toBe(false)
  })

  it('a timer that runs out on a paused picture does not pause it again after the resume', async () => {
    const view = await mount(true)
    await choose(view, '30')
    fireEvent.click(view.getByTestId('media-player-toggle'))
    expect(fakeHost.video?.paused).toBe(true)
    act(() => {
      vi.advanceTimersByTime(31 * 60_000)
    })
    fireEvent.click(view.getByTestId('media-player-toggle'))
    expect(fakeHost.video?.paused).toBe(false)
    at(10)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(fakeHost.video?.paused).toBe(false)
  })
})

describe('the controls over the picture', () => {
  const mount = async () => {
    fakeClock()
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': null,
    })
    await waitFor(() => expect(fakeHost.video).not.toBeNull())
    load(6000)
    return view
  }
  /** Time passes while the picture plays: a player that reports no new position is waiting. */
  let second = 0
  const wait = (ms: number): void => {
    for (let left = ms; left > 0; left -= 500) {
      act(() => {
        vi.advanceTimersByTime(Math.min(left, 500))
      })
      at((second += 1))
    }
  }

  it('fade a few seconds after the last touch while the picture plays', async () => {
    const view = await mount()
    expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
    wait(CONTROLS_HIDE_MS + 100)
    expect(view.queryByTestId('media-player-overlay')).toBeNull()
  })

  it('stay for as long as a finger holds the seek bar, then fade', async () => {
    const view = await mount()
    const seek = fakeHost.panResponders.at(-1)
    act(() => seek?.onPanResponderGrant?.({ nativeEvent: { locationX: 10, locationY: 0 } }))
    wait(CONTROLS_HIDE_MS * 3)
    expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
    act(() => seek?.onPanResponderRelease?.({}, { dx: 0, dy: 0 }))
    wait(CONTROLS_HIDE_MS - 500)
    expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
    wait(600)
    expect(view.queryByTestId('media-player-overlay')).toBeNull()
  })

  it('a finger that keeps moving keeps them up', async () => {
    const view = await mount()
    const page = view.getByTestId('media-player-page')
    wait(CONTROLS_HIDE_MS - 500)
    fireEvent.touchMove(page)
    wait(CONTROLS_HIDE_MS - 500)
    expect(view.queryByTestId('media-player-overlay')).not.toBeNull()
  })
})
