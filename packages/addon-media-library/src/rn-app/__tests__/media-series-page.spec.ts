// @vitest-environment jsdom
/**
 * The series page beyond its main button: the episodes the library lacks, what is not known about
 * them, the facts of the episode that plays, and the page of a computer.
 */
import { createElement } from 'react'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaSeriesScreen } from '../MediaSeriesScreen.js'
import { airLabel, parseAbsent, seasonChoices, seriesRows } from '../media-absent.js'
import { parseSummary } from '../media-model.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { forgetStartPicks } from '../media-start-tracks.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { Platform, listIndexScrolls, viewLayout, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

type Wire = Readonly<Record<string, unknown>>

const show = {
  id: 'sr1',
  kind: 'series',
  title: 'Harbour Lights',
  year: 2021,
  addedAt: 1,
  playable: false,
}
const episode = (season: number, number: number, over: Wire = {}): Wire => ({
  id: `e${season}-${number}`,
  kind: 'episode',
  title: `Part ${number}`,
  seriesId: 'sr1',
  seasonNumber: season,
  episodeNumber: number,
  addedAt: 1,
  durationMs: 2_820_000,
  playable: true,
  progress: null,
  ...over,
})
const watched = {
  itemId: 'x',
  positionMs: 0,
  durationMs: 2_820_000,
  watched: true,
  updatedAt: 1,
}
const lacking = (number: number, state: string, over: Wire = {}): Wire => ({
  seasonNumber: 1,
  episodeNumber: number,
  title: `Lost ${number}`,
  airDate: state === 'missing' ? '2020-03-01' : '2099-01-07',
  state,
  ...over,
})
const season = (n: number, total: number, seen: number): Wire => ({
  seasonNumber: n,
  episodeCount: total,
  watchedCount: seen,
  posterUrl: null,
})
const mount = (hub: Record<string, HubAnswer> = {}) =>
  mountScreen(createElement(MediaSeriesScreen, { seriesId: 'sr1' }), {
    'mediaLibrary.getItem': (input: Wire) =>
      input.itemId === 'sr1'
        ? show
        : {
            ...episode(1, 1),
            id: input.itemId,
            externalSubtitles: [],
            file: {
              container: 'matroska',
              sizeBytes: 1,
              durationMs: 1,
              probed: true,
              streams: [
                { index: 0, kind: 'video', codec: 'h264', language: null, height: 1080 },
                { index: 1, kind: 'audio', codec: 'aac', language: 'it' },
              ],
            },
          },
    'mediaLibrary.getItemDetails': {
      itemId: 'sr1',
      genres: ['Mystery', 'Drama'],
      runtimeMinutes: null,
      certification: '12+',
      creators: [{ id: 1, name: 'Orla Penn', photoPath: null }],
      directors: [],
      writers: [],
      cast: [],
      guestStars: [],
    },
    'mediaLibrary.listSeasons': [season(1, 2, 1)],
    'mediaLibrary.listEpisodes': (input: Wire) =>
      input.seasonNumber === 1 ? [episode(1, 1, { progress: watched }), episode(1, 4)] : [],
    'mediaLibrary.listContinue': [],
    'mediaLibrary.listAbsentEpisodes': null,
    ...hub,
  })
const rowTexts = (view: ReturnType<typeof mount>): readonly string[] =>
  view.queryAllByTestId(/^media-episode-/).map((row) => row.getAttribute('data-testid') ?? '')

beforeEach(() => {
  forgetStartPicks()
  listIndexScrolls.length = 0
  useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: true })
})
afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  windowSize.width = 390
  viewLayout.height = 0
})

describe('the rows of a season', () => {
  const owned = [episode(1, 1), episode(1, 4)].map((raw) => parseSummary(raw)!)

  it('an absent episode stands where its number puts it, and never beside its own file', () => {
    const absent = parseAbsent({
      episodes: [lacking(2, 'missing'), lacking(4, 'missing'), lacking(5, 'upcoming')],
      seasons: [],
    })!
    expect(seriesRows(owned, absent, 1).map((r) => [r.kind, r.key])).toEqual([
      ['episode', 'e1-1'],
      ['absent', 'absent-1-2'],
      ['episode', 'e1-4'],
      ['absent', 'absent-1-5'],
    ])
  })

  it('an answer about another season adds nothing', () => {
    const absent = parseAbsent({ episodes: [lacking(2, 'missing')], seasons: [] })
    expect(seriesRows(owned, absent, 2)).toHaveLength(2)
    expect(seriesRows(owned, null, 1)).toHaveLength(2)
  })

  it('a season the library holds nothing of is listed without a count', () => {
    const absent = parseAbsent({
      episodes: [],
      seasons: [
        { seasonNumber: 1, missing: 2, upcoming: 0 },
        { seasonNumber: 2, missing: 8, upcoming: 0 },
      ],
    })
    const held = [
      { seasonNumber: 1, episodeCount: 2, watchedCount: 1, posterUrl: null },
      { seasonNumber: 3, episodeCount: 6, watchedCount: 0, posterUrl: null },
    ]
    expect(seasonChoices(held, absent).map((s) => [s.seasonNumber, s.count])).toEqual([
      [1, { watched: 1, total: 2 }],
      [2, null],
      [3, { watched: 0, total: 6 }],
    ])
  })

  it('says when an upcoming one airs in the calendar of the date, not of the clock', () => {
    const noon = new Date(2026, 0, 7, 12).getTime()
    expect(airLabel('2026-01-07', noon, 'en')).toEqual({ today: true })
    expect(airLabel('2026-01-09', noon, 'en')).toEqual({ today: false, date: 'Jan 9' })
    // another year says which
    expect(airLabel('2027-01-09', noon, 'en')).toEqual({ today: false, date: 'Jan 9, 2027' })
  })
})

describe('the episode Resume would continue', () => {
  const left = { ...watched, itemId: 'e1-4', positionMs: 1_200_000, watched: false, updatedAt: 9 }
  const begun = {
    'mediaLibrary.listEpisodes': [
      episode(1, 1, { progress: watched }),
      episode(1, 4, { progress: left }),
    ],
  }

  it('"never begun" outranks the older list: Play, and nothing to start over', async () => {
    const view = mount({ ...begun, 'mediaLibrary.getProgress': null })
    expect(await view.findByText('Play S01E04')).toBeTruthy()
    expect(view.queryByTestId('media-from-start')).toBeNull()
  })

  it('a position that could not be read keeps what the list said', async () => {
    let asked = 0
    const view = mount({
      ...begun,
      'mediaLibrary.getProgress': () => {
        asked += 1
        return Promise.reject(new Error('down'))
      },
    })
    await waitFor(() => expect(asked).toBeGreaterThan(0))
    await act(() => new Promise((done) => setTimeout(done, 20)))
    expect(view.getByText('Resume S01E04 · 27m left')).toBeTruthy()
    expect(view.getByTestId('media-from-start')).toBeTruthy()
  })
})

describe("the phone's second row of buttons", () => {
  const begun = {
    'mediaLibrary.listEpisodes': [
      episode(1, 4, { progress: { ...watched, positionMs: 1_200_000, watched: false } }),
    ],
  }
  afterEach(() => {
    windowSize.fontScale = 1
  })

  it('with large text "Start over" is its glyph, and still has its name', async () => {
    windowSize.fontScale = 1.4
    const view = mount(begun)
    const button = await view.findByTestId('media-from-start')
    expect(button.textContent).not.toContain('Start over')
    expect(button.getAttribute('aria-label')).toBe('Start over')
  })
})

describe('the order of the page', () => {
  it.each([390, 1440])('at %i wide the cast comes after the episodes', async (width) => {
    if (width > 1000) Platform.OS = 'web'
    windowSize.width = width
    const view = mount({
      'mediaLibrary.getItemDetails': {
        itemId: 'sr1',
        genres: [],
        runtimeMinutes: null,
        certification: null,
        creators: [],
        directors: [],
        writers: [],
        cast: [{ id: 7, name: 'Tova Reid', photoPath: null, character: 'Nora' }],
        guestStars: [],
      },
    })
    const actor = await waitFor(() => view.getByText('Tova Reid'))
    const row = await waitFor(() => view.getByTestId('media-episode-e1-4'))
    expect(row.compareDocumentPosition(actor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('what the library lacks, on the page', () => {
  it('a missing episode is in the list, marked, and cannot be pressed', async () => {
    const view = mount({
      'mediaLibrary.listAbsentEpisodes': {
        episodes: [lacking(2, 'missing'), lacking(5, 'upcoming')],
        seasons: [{ seasonNumber: 1, missing: 1, upcoming: 1 }],
      },
    })
    await waitFor(() =>
      expect(rowTexts(view)).toEqual([
        'media-episode-e1-1',
        'media-episode-absent-1-2',
        'media-episode-e1-4',
        'media-episode-absent-1-5',
      ]),
    )
    const row = view.getByTestId('media-episode-absent-1-2')
    expect(row.textContent).toBe('S01E02 · Lost 2Missing')
    expect(row.getAttribute('aria-label')).toBe('S01E02, Lost 2. Missing from the library')
    expect(row.querySelector('button')).toBeNull()
    expect(view.getByTestId('media-episode-absent-1-5').textContent).toContain(
      'Airs on Jan 7, 2099',
    )
  })

  it.each([
    ['not known', null],
    ['a hub that failed', () => Promise.reject(new Error('down'))],
    ['not answered yet', () => new Promise(() => undefined)],
  ])('%s: the episodes are shown and nothing is called missing', async (_name, answer) => {
    const view = mount({ 'mediaLibrary.listAbsentEpisodes': answer })
    await view.findByText('S01E04 · Part 4')
    expect(view.queryByText('Missing')).toBeNull()
    expect(rowTexts(view)).toHaveLength(2)
  })

  it('an absent episode without a name is read by its number alone', async () => {
    const nameless = { title: null }
    const view = mount({
      'mediaLibrary.listAbsentEpisodes': {
        episodes: [lacking(2, 'missing', nameless), lacking(5, 'upcoming', nameless)],
        seasons: [{ seasonNumber: 1, missing: 1, upcoming: 1 }],
      },
    })
    const missing = await view.findByTestId('media-episode-absent-1-2')
    expect(missing.getAttribute('aria-label')).toBe('S01E02. Missing from the library')
    expect(view.getByTestId('media-episode-absent-1-5').getAttribute('aria-label')).toBe(
      'S01E05. Airs on Jan 7, 2099',
    )
  })

  describe('choosing a season', () => {
    const two = { seasonNumber: 2 }
    const absent = (input: Wire): Wire => ({
      episodes:
        input.seasonNumber === 2 ? [lacking(2, 'missing', two), lacking(3, 'missing', two)] : [],
      seasons: [{ seasonNumber: 2, missing: 2, upcoming: 0 }],
    })
    const seasons = {
      'mediaLibrary.listSeasons': [season(1, 2, 1), season(2, 2, 1)],
      'mediaLibrary.listEpisodes': async (input: Wire) => {
        await new Promise((done) => setTimeout(done, 40))
        return input.seasonNumber === 2
          ? [episode(2, 1, { progress: watched }), episode(2, 4)]
          : [episode(1, 1)]
      },
    }

    it('lands on the row of the first unwatched one, absent rows counted when they are known', async () => {
      viewLayout.height = 400
      const view = mount({ ...seasons, 'mediaLibrary.listAbsentEpisodes': absent })
      await view.findByText('S01E01 · Part 1')
      fireEvent.click(view.getByTestId('media-season-2'))
      await waitFor(() =>
        expect(listIndexScrolls).toEqual([{ list: 'media-series-list', index: 3 }]),
      )
    })

    it('does not wait for the absent ones, and does not scroll again when they arrive', async () => {
      viewLayout.height = 400
      let answer: () => void = () => undefined
      const view = mount({
        ...seasons,
        'mediaLibrary.listAbsentEpisodes': (input: Wire) =>
          input.seasonNumber === 2
            ? new Promise((done) => {
                answer = () => done(absent(input))
              })
            : absent(input),
      })
      await view.findByText('S01E01 · Part 1')
      fireEvent.click(view.getByTestId('media-season-2'))
      const landed = [{ list: 'media-series-list', index: 1 }]
      await waitFor(() => expect(listIndexScrolls).toEqual(landed))
      answer()
      await view.findByTestId('media-episode-absent-2-3')
      expect(listIndexScrolls).toEqual(landed)
    })
  })
})

describe('what the series page says', () => {
  it('the rating, the genres and the file of the episode that plays', async () => {
    const view = mount()
    await waitFor(() =>
      expect(view.getByTestId('media-facts').textContent).toBe(
        'Video1080pAudioItalianSubtitlesNone',
      ),
    )
    const meta = view.getByTestId('media-title-meta')
    await waitFor(() => expect(meta.textContent).toContain('12+'))
    expect(meta.textContent).toContain('Mystery, Drama')
    expect(fakeHost.navCalls).toEqual([])
  })

  it('on a computer: poster, creators, and the seasons as pills with what was watched', async () => {
    Platform.OS = 'web'
    windowSize.width = 1440
    const view = mount({
      'mediaLibrary.listSeasons': [season(1, 8, 8), season(2, 8, 3)],
      'mediaLibrary.listAbsentEpisodes': {
        episodes: [],
        seasons: [{ seasonNumber: 3, missing: 6, upcoming: 0 }],
      },
    })
    expect(await view.findByTestId('media-title-poster')).toBeTruthy()
    await waitFor(() =>
      expect(view.getByTestId('media-facts').textContent).toContain('Created byOrla Penn'),
    )
    expect(view.getByTestId('media-season-1').textContent).toBe('Season 1 · 8/8')
    expect(view.getByTestId('media-season-2').getAttribute('data-selected')).toBe('true')
    // nothing of the third is in the library: no count, never 0/0
    await waitFor(() => expect(view.getByTestId('media-season-3').textContent).toBe('Season 3'))
    expect(view.getByTestId('media-title-meta').textContent).toContain('11 of 16 episodes watched')
  })

  it('what the button plays is awaited from the season the page opened on, not from the one looked at', async () => {
    Platform.OS = 'web'
    windowSize.width = 1440
    let answer: (episodes: unknown) => void = () => undefined
    const first = new Promise((done) => {
      answer = done
    })
    const view = mount({
      'mediaLibrary.listSeasons': [season(1, 2, 1), season(2, 2, 0)],
      'mediaLibrary.listEpisodes': (input: Wire) =>
        input.seasonNumber === 1 ? first : [episode(2, 1)],
    })
    fireEvent.click(await view.findByTestId('media-season-2'))
    await waitFor(() => expect(rowTexts(view)).toEqual(['media-episode-e2-1']))
    expect(view.getByTestId('media-series-actions-pending')).toBeTruthy()
    await act(async () => answer([episode(1, 1)]))
    expect(await view.findByText(/^Play S01E01/)).toBeTruthy()
    expect(view.queryByTestId('media-series-actions-pending')).toBeNull()
  })
})
