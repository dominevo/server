// @vitest-environment jsdom
/** The title at the top of a computer's home: which one it is, and what its buttons do. */
import { createElement } from 'react'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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
})
