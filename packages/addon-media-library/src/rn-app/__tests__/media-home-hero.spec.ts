// @vitest-environment jsdom
/** The title at the top of a computer's home: which one it is, and what its buttons do. */
import { createElement } from 'react'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROGRESS_REREAD_INTERVAL_MS } from '../../progress-cadence.js'
import { MediaHomeScreen } from '../MediaHomeScreen.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { Platform, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

type Wire = Readonly<Record<string, unknown>>

const LONG = 6_720_000
const row = (id: string, over: Wire = {}): Wire => ({
  id,
  kind: 'movie',
  title: `Film ${id}`,
  year: 2023,
  addedAt: 1,
  durationMs: LONG,
  playable: true,
  posterPath: null,
  progress: null,
  ...over,
})
const left = (itemId: string, over: Wire = {}): Wire => ({
  itemId,
  positionMs: 2_470_000,
  durationMs: LONG,
  watched: false,
  updatedAt: 5,
  ...over,
})
const part = (over: Wire = {}): Wire =>
  row('e4', {
    kind: 'episode',
    title: 'The Dead Track',
    seriesId: 'sr1',
    seasonNumber: 2,
    episodeNumber: 4,
    ...over,
  })
const mount = (hub: Record<string, HubAnswer> = {}) =>
  mountScreen(createElement(MediaHomeScreen), {
    'mediaLibrary.listContinue': [],
    'mediaLibrary.listRecentlyAdded': [],
    'mediaLibrary.listWatchlist': { items: [], total: 0 },
    'mediaLibrary.getItem': (input: Wire) =>
      input.itemId === 'sr1'
        ? row('sr1', {
            kind: 'series',
            title: 'Nine Moons',
            overview: 'A station.',
            playable: false,
          })
        : row(String(input.itemId), { overview: 'A keeper comes home.' }),
    'mediaLibrary.getItemDetails': null,
    'mediaLibrary.getProgress': (input: Wire) => left(String(input.itemId)),
    ...hub,
  })
const opened = (): unknown => fakeHost.navCalls.at(-1)?.args

beforeEach(() => {
  Platform.OS = 'web'
  windowSize.width = 1440
})
afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  windowSize.width = 390
})

describe('the title at the top of the home', () => {
  it('is the one being watched, with Resume and From the beginning', async () => {
    const view = mount({
      'mediaLibrary.listContinue': [{ item: row('m1'), progress: left('m1'), upNext: false }],
      'mediaLibrary.listRecentlyAdded': [{ ...row('r1'), reason: 'new' }],
    })
    const hero = await view.findByTestId('media-home-hero')
    expect(hero.textContent).toContain('You are watching')
    expect(hero.textContent).toContain('Film m1')
    await waitFor(() => expect(hero.textContent).toContain('A keeper comes home.'))
    fireEvent.click(view.getByTestId('media-hero-play'))
    expect(view.getByTestId('media-hero-play').textContent).toBe('Resume at 41:07')
    expect(opened()).toEqual(['Play', expect.objectContaining({ id: 'm1' })])
    fireEvent.click(view.getByTestId('media-hero-start'))
    expect(opened()).toEqual(['Play', { id: 'm1', at: 0 }])
  })

  it('an episode speaks for its series and says which one it plays', async () => {
    const view = mount({
      'mediaLibrary.listContinue': [{ item: part(), progress: left('e4'), upNext: false }],
    })
    const hero = await view.findByTestId('media-home-hero')
    await waitFor(() => expect(hero.textContent).toContain('Nine Moons'))
    expect(hero.textContent).toContain('S02E04 · The Dead Track')
    expect(view.getByTestId('media-hero-play').textContent).toBe('Resume S02E04 · 1h 10m left')
  })

  it('the next episode of a finished one is played, with nothing to start over', async () => {
    const view = mount({
      'mediaLibrary.listContinue': [
        { item: part(), progress: left('e4', { positionMs: 0 }), upNext: true },
      ],
      'mediaLibrary.getProgress': null,
    })
    expect((await view.findByTestId('media-hero-play')).textContent).toBe('Play S02E04')
    expect(view.queryByTestId('media-hero-start')).toBeNull()
  })

  it('is the last added when nothing is being watched', async () => {
    const view = mount({
      'mediaLibrary.listRecentlyAdded': [{ ...row('r1'), reason: 'new' }],
      'mediaLibrary.getProgress': null,
    })
    const hero = await view.findByTestId('media-home-hero')
    expect(hero.textContent).toContain('Added last')
    expect(view.getByTestId('media-hero-play').textContent).toBe('Play')
  })

  it('a series added last opens its page: no episode of it is chosen for the person', async () => {
    const view = mount({
      'mediaLibrary.listRecentlyAdded': [
        { ...row('sr1', { kind: 'series', title: 'Nine Moons' }), reason: 'new' },
      ],
    })
    fireEvent.click(await view.findByTestId('media-hero-open'))
    expect(view.queryByTestId('media-hero-play')).toBeNull()
    expect(opened()).toEqual(['Series', expect.objectContaining({ id: 'sr1' })])
  })

  it('is not there while what is being watched is not known', async () => {
    const view = mount({
      'mediaLibrary.listContinue': () => Promise.reject(new Error('down')),
      'mediaLibrary.listRecentlyAdded': [{ ...row('r1'), reason: 'new' }],
    })
    await view.findByTestId('media-rail-recent')
    expect(view.queryByTestId('media-home-hero')).toBeNull()
  })

  it('a phone has none', async () => {
    Platform.OS = 'ios'
    windowSize.width = 390
    const view = mount({
      'mediaLibrary.listContinue': [{ item: row('m1'), progress: left('m1'), upNext: false }],
    })
    await view.findByTestId('media-rail-continue')
    expect(view.queryByTestId('media-home-hero')).toBeNull()
  })

  const casting = {
    'auth.me': { id: 'u1' },
    'mediaCast.listTargets': [
      { deviceId: 1, name: 'Living room TV', state: 'idle', busy: false, sessionId: null },
    ],
    'mediaCast.start': { ok: false, reason: 'receiver-unavailable' },
  }
  const sent = async (hub: Record<string, HubAnswer>, settled: boolean): Promise<unknown> => {
    const view = mount({ ...casting, ...hub })
    await view.findByTestId('media-hero-cast')
    // nothing on the page says the position answered: give the fake hub the time to
    if (settled) await act(() => new Promise((done) => setTimeout(done, 50)))
    fireEvent.click(view.getByTestId('media-hero-cast'))
    fireEvent.click(await view.findByText('Play on Living room TV'))
    const start = () => fakeHost.mutations.find((m) => m.method === 'start')
    await waitFor(() => expect(start()).toBeDefined())
    return start()?.input
  }
  const latest = { 'mediaLibrary.listRecentlyAdded': [{ ...row('r1'), reason: 'new' }] }
  const next = {
    'mediaLibrary.listContinue': [
      { item: part(), progress: left('e4', { positionMs: 0 }), upNext: true },
    ],
  }

  it.each([
    ['the last added', latest, 'r1'],
    ['the next episode', next, 'e4'],
  ])('%s, begun elsewhere, is cast from its saved position', async (_name, hub, itemId) => {
    expect(await sent(hub, true)).toMatchObject({ itemId, positionMs: 2_467_000 })
  })

  it.each([
    ['has not answered', () => new Promise(() => undefined)],
    ['failed', () => Promise.reject(new Error('down'))],
  ])('a position that %s is said to be not known, never sent as the start', async (_name, answer) => {
    const watching = {
      'mediaLibrary.listContinue': [{ item: row('m1'), progress: left('m1'), upNext: false }],
    }
    for (const hub of [latest, watching]) {
      const view = mount({ ...casting, ...hub, 'mediaLibrary.getProgress': answer })
      fireEvent.click(await view.findByTestId('media-hero-cast'))
      expect(await view.findByTestId('media-cast-position-unknown')).toBeTruthy()
      fireEvent.click(view.getByTestId('media-cast-start'))
      await act(() => new Promise((done) => setTimeout(done, 20)))
      expect(fakeHost.mutations).toEqual([])
      cleanup()
    }
  })

  it('a sheet opened before the position answered starts from it once it does', async () => {
    let answer: () => void = () => undefined
    const view = mount({
      ...casting,
      ...latest,
      'mediaLibrary.getProgress': () =>
        new Promise((done) => {
          answer = () => done(left('r1'))
        }),
    })
    fireEvent.click(await view.findByTestId('media-hero-cast'))
    await view.findByTestId('media-cast-position-unknown')
    answer()
    await waitFor(() => expect(view.queryByTestId('media-cast-position-unknown')).toBeNull())
    fireEvent.click(view.getByTestId('media-cast-start'))
    await waitFor(() =>
      expect(fakeHost.mutations[0]?.input).toMatchObject({ positionMs: 2_467_000 }),
    )
  })

  const watching = {
    'mediaLibrary.listContinue': [
      { item: row('m1', { progress: left('m1') }), progress: left('m1'), upNext: false },
    ],
  }

  it('"never begun" outranks the older row: Play, nothing to start over, and the TV at zero', async () => {
    const view = mount({ ...casting, ...watching, 'mediaLibrary.getProgress': null })
    const play = await view.findByTestId('media-hero-play')
    await waitFor(() => expect(play.textContent).toBe('Play'))
    expect(view.queryByTestId('media-hero-start')).toBeNull()
    cleanup()
    expect(await sent({ ...watching, 'mediaLibrary.getProgress': null }, true)).toMatchObject({
      positionMs: 0,
    })
  })

  it('a first read that fails keeps the row; choosing a TV asks again', async () => {
    let down = true
    const view = mount({
      ...casting,
      ...watching,
      'mediaLibrary.getProgress': () =>
        down ? Promise.reject(new Error('down')) : left('m1', { positionMs: 3_003_000 }),
    })
    await view.findByTestId('media-hero-cast')
    await act(() => new Promise((done) => setTimeout(done, 50)))
    expect(view.getByTestId('media-hero-play').textContent).toBe('Resume at 41:07')
    down = false
    fireEvent.click(view.getByTestId('media-hero-cast'))
    await waitFor(() => expect(view.getByTestId('media-hero-play').textContent).toContain('50:00'))
    fireEvent.click(await view.findByTestId('media-cast-start'))
    await waitFor(() =>
      expect(fakeHost.mutations[0]?.input).toMatchObject({ positionMs: 3_000_000 }),
    )
  })

  it('a re-read that fails keeps the last answer for a TV', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setInterval', 'clearInterval'] })
    try {
      let asked = 0
      const view = mount({
        ...casting,
        ...latest,
        'mediaLibrary.getProgress': () => {
          asked += 1
          return asked === 1 ? left('r1') : Promise.reject(new Error('down'))
        },
      })
      await view.findByTestId('media-hero-cast')
      await waitFor(() => expect(asked).toBe(1))
      await act(async () => vi.advanceTimersByTime(PROGRESS_REREAD_INTERVAL_MS + 100))
      await waitFor(() => expect(asked).toBeGreaterThan(1))
      await act(() => new Promise((done) => setTimeout(done, 20)))
      fireEvent.click(view.getByTestId('media-hero-cast'))
      fireEvent.click(await view.findByTestId('media-cast-start'))
      await waitFor(() =>
        expect(fakeHost.mutations[0]?.input).toMatchObject({ positionMs: 2_467_000 }),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('a title nobody began is cast from the start once the hub said so', async () => {
    expect(await sent({ ...latest, 'mediaLibrary.getProgress': null }, true)).toMatchObject({
      positionMs: 0,
    })
  })
})
