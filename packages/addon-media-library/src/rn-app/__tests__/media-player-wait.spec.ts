// @vitest-environment jsdom
/**
 * A picture that does not come (planning#1571): the player says it is waiting, gives up after a bound
 * with a Retry that goes on from the same point, leaves its steps in the log, and a
 * title sent to a TV and brought back is played by a new player from where the TV was.
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import { MediaCastRemoteScreen } from '../MediaCastRemoteScreen.js'
import { MediaPlayerScreen } from '../MediaPlayerScreen.js'
import {
  createPlayerWait,
  STALL_AFTER_MS,
  WAIT_LIMIT_MS,
  WAIT_LONG_MS,
  WAIT_SHOWN_AFTER_MS,
  type WaitEvent,
} from '../media-player-wait.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

describe('the wait, by itself', () => {
  const make = () => {
    const events: WaitEvent[] = []
    return { events, wait: createPlayerWait((e) => events.push(e)) }
  }
  const pass = (wait: ReturnType<typeof make>['wait'], ms: number): void => {
    for (let t = 0; t < ms; t += 250) wait.tick(250)
  }

  const kinds = (events: readonly WaitEvent[]): string[] => events.map((e) => e.kind)

  it('a file that never comes is waited for, told once as it lasts, then given up once', () => {
    const { events, wait } = make()
    wait.opened(0)
    pass(wait, WAIT_LIMIT_MS)
    const why = { cause: 'open', loaded: false }
    expect(events).toEqual([
      { kind: 'started', ...why, elapsedMs: WAIT_SHOWN_AFTER_MS },
      { kind: 'lasts', ...why, elapsedMs: WAIT_LONG_MS },
      { kind: 'exceeded', ...why, elapsedMs: WAIT_LIMIT_MS },
    ])
  })

  it('landing on the start is not playing; going on from it is', () => {
    const { events, wait } = make()
    wait.opened(0)
    pass(wait, WAIT_SHOWN_AFTER_MS)
    wait.loaded()
    wait.startsAt(600_000)
    expect(wait.moved(600_040)).toBeNull()
    expect(events.length).toBe(1)
    expect(wait.moved(600_540)).toBe('here')
    expect(events[1]).toEqual({
      kind: 'ended',
      by: 'running',
      cause: 'open',
      loaded: true,
      elapsedMs: WAIT_SHOWN_AFTER_MS,
    })
  })

  /** The player reports every 500 ms, playing on from `from`; what each report said. */
  const plays = (wait: ReturnType<typeof make>['wait'], from: number, reports: number) =>
    Array.from({ length: reports }, (_, i) => {
      pass(wait, 500)
      return wait.moved(from + i * 500)
    })

  it('a position far from the start that does not play on is nobody’s', () => {
    const { events, wait } = make()
    wait.opened(600_000)
    pass(wait, WAIT_SHOWN_AFTER_MS)
    // stands still, starts and stops, jumps about
    for (const at of [0, 0, 0, 500, 1_000, 1_000, 9_000, 9_500, 0, 500])
      expect(wait.moved(at)).toBeNull()
    pass(wait, WAIT_LIMIT_MS - WAIT_SHOWN_AFTER_MS)
    expect(kinds(events)).toEqual(['started', 'lasts', 'exceeded'])
  })

  it('a landing a little before the start plays on from there', () => {
    const { wait } = make()
    wait.opened(600_000)
    expect(wait.moved(599_200)).toBeNull()
    expect(wait.moved(599_700)).toBe('here')
  })

  it.each([
    ['the top', 0],
    ['6 seconds before the start', 594_000],
    ['well past it', 700_000],
  ])('a film that plays on from %s for 3 seconds is there: it runs', (_, from) => {
    const { events, wait } = make()
    wait.opened(600_000)
    wait.loaded()
    const said = plays(wait, from, 7)
    expect(said).toEqual([null, null, null, null, null, null, 'elsewhere'])
    expect(plays(wait, from + 3_500, 80).every((at) => at === 'here')).toBe(true)
    expect(kinds(events)).toEqual(['started', 'ended'])
  })

  it('a landing up to 30 seconds past the start is one', () => {
    const { wait } = make()
    wait.opened(600_000)
    expect(plays(wait, 612_000, 3)).toEqual([null, 'here', 'here'])
    wait.opened(600_000)
    expect(plays(wait, 629_000, 2)).toEqual([null, 'here'])
  })

  it('the 0 before the jump, also twice, does not count towards playing elsewhere', () => {
    const { wait } = make()
    wait.opened(600_000)
    expect([0, 0, 600_000].map((at) => wait.moved(at))).toEqual([null, null, null])
    expect(wait.moved(600_500)).toBe('here')
  })

  it('a jump back does not land on the place it left', () => {
    const { wait } = make()
    wait.opened(0)
    wait.moved(500)
    wait.sought(900_000)
    wait.moved(900_500)
    wait.sought(890_500)
    expect([900_600, 901_100].map((at) => wait.moved(at))).toEqual([null, null])
    expect([890_500, 891_000].map((at) => wait.moved(at))).toEqual([null, 'here'])
  })

  it('a picture that stops moving without a word is waiting too', () => {
    const { events, wait } = make()
    wait.opened(0)
    wait.moved(500)
    pass(wait, STALL_AFTER_MS - 250)
    expect(events).toEqual([])
    wait.tick(250)
    expect(events).toMatchObject([{ kind: 'started', cause: 'stalled' }])
  })

  it('shows sooner when the player itself says it is buffering', () => {
    const { events, wait } = make()
    wait.opened(0)
    wait.moved(500)
    wait.buffering(true)
    pass(wait, WAIT_SHOWN_AFTER_MS)
    expect(events).toMatchObject([{ kind: 'started', cause: 'buffering' }])
  })

  it('a pause ends it, and the time before the pause does not count after it', () => {
    const { events, wait } = make()
    wait.opened(0)
    pass(wait, WAIT_LIMIT_MS - 1_000)
    wait.rest()
    expect(events.at(-1)).toMatchObject({ kind: 'ended', by: 'rest' })
    pass(wait, WAIT_LIMIT_MS - 1_000)
    expect(events.some((e) => e.kind === 'exceeded')).toBe(false)
  })

  it('a seek gives a wait its whole time again, and says how long it all lasted', () => {
    const { events, wait } = make()
    wait.opened(0)
    wait.moved(500)
    pass(wait, 20_000)
    wait.sought(900_000)
    pass(wait, WAIT_LIMIT_MS - 250)
    expect(kinds(events)).toEqual(['started', 'lasts'])
    wait.tick(250)
    expect(events.at(-1)).toMatchObject({
      kind: 'exceeded',
      elapsedMs: 50_000,
    })
  })

  it('a picture that plays on where it was did not take the seek: it runs', () => {
    const { events, wait } = make()
    wait.opened(0)
    wait.moved(500)
    wait.sought(900_000)
    pass(wait, STALL_AFTER_MS)
    const played = [1_000, 2_000, 3_000].map((at) => wait.moved(at))
    expect(played).toEqual([null, null, null])
    expect(wait.moved(4_000)).toBe('elsewhere')
    expect(events.at(-1)).toMatchObject({ kind: 'ended', by: 'running' })
  })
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
}
const SAVED = {
  itemId: 'm1',
  positionMs: 603_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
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
const pass = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
const waits = () => fakeHost.logs.filter((l) => l.message.startsWith('playback wait'))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the player in front of a file that does not come', () => {
  const mount = async () => {
    const view = mountScreen(createElement(MediaPlayerScreen, { itemId: 'm1' }), {
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': SAVED,
    })
    await pass(10)
    expect(fakeHost.videosOpen).toBe(1)
    return view
  }

  it('says it is loading, with the way out in sight, until the picture moves', async () => {
    const view = await mount()
    expect(view.queryByTestId('media-player-waiting')).toBeNull()
    await pass(WAIT_SHOWN_AFTER_MS)
    expect(view.getByTestId('media-player-waiting').textContent).toContain('Loading the video')
    // longer than the controls stay by themselves
    await pass(10_000)
    expect(view.getByLabelText('Close the player')).toBeTruthy()
    load()
    at(600)
    expect(view.queryByTestId('media-player-waiting')).not.toBeNull()
    at(600.5)
    expect(view.queryByTestId('media-player-waiting')).toBeNull()
    expect(waits().map((l) => l.message)).toEqual([
      'playback wait started',
      'playback wait lasts',
      'playback wait ended',
    ])
    expect(waits()[2]?.data).toMatchObject({
      itemId: 'm1',
      positionMs: 600_000,
      by: 'running',
    })
  })

  it('gives up at the bound, lets the file go, and Retry goes on from the same point', async () => {
    const view = await mount()
    load()
    at(600.5)
    at(1235)
    await pass(WAIT_LIMIT_MS + STALL_AFTER_MS)
    expect(view.getByTestId('media-cannot-play').textContent).toContain(
      'The video is taking too long',
    )
    expect(fakeHost.videosOpen).toBe(0)
    expect(waits().at(-1)).toMatchObject({
      level: 'warn',
      message: 'playback wait given up',
      data: { itemId: 'm1', positionMs: 1_235_000, elapsedMs: WAIT_LIMIT_MS },
    })
    // the page that asks does not count on
    const said = waits().length
    await pass(WAIT_LIMIT_MS * 2)
    expect(waits().length).toBe(said)

    fireEvent.click(view.getByTestId('media-cannot-retry'))
    await pass(10)
    expect(view.queryByTestId('media-cannot-play')).toBeNull()
    expect(fakeHost.videosOpen).toBe(1)
    expect(fakeHost.videosMounted).toBe(2)
    expect(fakeHost.video?.source?.startPosition).toBe(1_235_000)
  })

  it('a paused picture is not waiting', async () => {
    const view = await mount()
    fireEvent.click(view.getByTestId('media-player-toggle'))
    await pass(WAIT_LIMIT_MS * 2)
    expect(view.queryByTestId('media-player-waiting')).toBeNull()
    expect(view.queryByTestId('media-cannot-play')).toBeNull()
  })

  it('a source that starts in the right place is not sought again; a wrong length still is', async () => {
    await mount()
    load()
    expect(fakeHost.seeks).toEqual([])
    cleanup()
    await mount()
    // the file is much shorter than the hub said: the saved place is its end, so it starts over
    act(() =>
      fakeHost.video?.onLoad?.({
        duration: 604,
        audioTracks: [],
        textTracks: [],
      }),
    )
    expect(fakeHost.video?.source?.startPosition).toBe(600_000)
    expect(fakeHost.seeks).toEqual([0])
  })
})

describe('sent to a TV, stopped there, and played here again', () => {
  const TV = {
    deviceId: 1,
    name: 'Living room TV',
    state: 'idle',
    busy: false,
    sessionId: null,
  }
  const session = (over: Record<string, unknown> = {}) => ({
    sessionId: 's1',
    itemId: 'm1',
    deviceId: 1,
    userId: 'u1',
    state: 'loading',
    positionMs: null,
    durationMs: null,
    startedAt: 1,
    endedReason: null,
    ...over,
  })
  /** The one page on top: where the last `replace` went, as the stack shows it. */
  function Pages(): ReactNode {
    const [name, params] =
      fakeHost.navCalls.filter((c) => c.method === 'replace').at(-1)?.args ?? []
    const at = typeof params === 'object' && params !== null && 'at' in params ? params.at : null
    return name === 'Cast'
      ? createElement(MediaCastRemoteScreen, { key: 'cast', sessionId: 's1' })
      : createElement(MediaPlayerScreen, {
          key: name === undefined ? 'first' : 'again',
          itemId: 'm1',
          startAtMs: typeof at === 'number' ? at : null,
        })
  }

  it('a new player opens where the TV was, and says it is waiting until it moves', async () => {
    const view = mountScreen(createElement(Pages), {
      'auth.me': { id: 'u1' },
      'mediaLibrary.getItem': MOVIE,
      'mediaLibrary.getProgress': SAVED,
      'mediaCast.listTargets': [TV],
      'mediaCast.list': [],
      'mediaCast.start': { ok: true, session: session() },
      'mediaCast.get': session({
        state: 'playing',
        positionMs: 2_467_000,
        durationMs: 6_000_000,
      }),
      'mediaCast.stop': { ok: true, positionMs: 2_470_000 },
    })
    await pass(50)
    load()
    at(600.5)
    at(700.5)
    expect(fakeHost.videosOpen).toBe(1)

    fireEvent.click(view.getByTestId('media-player-cast'))
    await pass(50)
    fireEvent.click(view.getByText('Play on Living room TV'))
    await pass(50)
    // the file is let go as the TV takes the title, before the page has changed
    expect(fakeHost.videosOpen).toBe(0)

    view.again()
    await pass(50)
    fireEvent.click(view.getByTestId('media-cast-continue'))
    await pass(50)
    view.again()
    await pass(WAIT_SHOWN_AFTER_MS + 100)
    expect(fakeHost.videosMounted).toBe(2)
    expect(fakeHost.videosOpen).toBe(1)
    expect(fakeHost.video?.paused).toBe(false)
    expect(fakeHost.video?.source?.startPosition).toBe(2_470_000)
    expect(view.getByTestId('media-player-waiting')).toBeTruthy()
    load()
    at(2470)
    at(2470.5)
    expect(view.queryByTestId('media-player-waiting')).toBeNull()
    expect(fakeHost.seeks).toEqual([])
  })
})
