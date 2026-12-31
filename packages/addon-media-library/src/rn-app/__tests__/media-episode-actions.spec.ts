// @vitest-environment jsdom
/**
 * An episode of the series page: marking it watched without the page being loaded again, the one
 * menu of the page, and the sheet of everything known about the episode.
 */
import { createElement } from 'react'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaSeriesScreen } from '../MediaSeriesScreen.js'
import { applyItemMark } from '../media-mark-cache.js'
import { markPendingOf } from '../media-mark-pending.js'
import { useEpisodes, useMediaProgressWriter, type MediaProgressWriter } from '../use-media.js'
import { DEFAULT_MEDIA_PREFS, useMediaPrefsStore } from '../media-prefs-store.js'
import { forgetStartPicks } from '../media-start-tracks.js'
import { fakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { accessibilityActionsOf, longPress } from './host-stubs/react-native.js'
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
const episode = (number: number, over: Wire = {}): Wire => ({
  id: `e${number}`,
  kind: 'episode',
  title: `Part ${number}`,
  seriesId: 'sr1',
  seasonNumber: 1,
  episodeNumber: number,
  addedAt: 1,
  durationMs: 2_820_000,
  playable: true,
  progress: null,
  overview: `What happens in part ${number}.`,
  ...over,
})
const marked = (itemId: unknown, watched: unknown, updatedAt: unknown = 5): Wire => ({
  itemId,
  positionMs: watched === true ? 2_820_000 : 0,
  durationMs: 2_820_000,
  watched,
  updatedAt,
})
const file = {
  container: 'matroska',
  sizeBytes: 3_400_000_000,
  durationMs: 2_820_000,
  probed: true,
  streams: [
    { index: 0, kind: 'video', codec: 'hevc', language: null, height: 2160, hdr: 'hdr10' },
    { index: 1, kind: 'audio', codec: 'eac3', language: 'it', channels: 6 },
    { index: 2, kind: 'audio', codec: 'aac', language: 'en', channels: 2 },
    { index: 3, kind: 'subtitle', codec: 'srt', language: 'en' },
  ],
}
const person = (id: number, name: string): Wire => ({ id, name, photoPath: null })

const mount = (hub: Record<string, HubAnswer> = {}) =>
  mountScreen(createElement(MediaSeriesScreen, { seriesId: 'sr1' }), {
    'mediaLibrary.getItem': (input: Wire) =>
      input.itemId === 'sr1'
        ? show
        : { ...episode(1), id: input.itemId, externalSubtitles: [], file },
    'mediaLibrary.getItemDetails': (input: Wire) => ({
      itemId: input.itemId,
      genres: [],
      runtimeMinutes: 47,
      certification: '12+',
      creators: [],
      directors: [person(1, 'Orla Penn')],
      writers: [person(2, 'Ivo Marsh')],
      cast: [],
      guestStars: [{ ...person(3, 'Tess Vale'), character: 'The pilot', order: 0 }],
    }),
    'mediaLibrary.listSeasons': [
      { seasonNumber: 1, episodeCount: 2, watchedCount: 0, posterUrl: null },
    ],
    'mediaLibrary.listEpisodes': [episode(1), episode(2)],
    'mediaLibrary.listContinue': [],
    'mediaLibrary.listAbsentEpisodes': null,
    'mediaLibrary.markWatched': (input: Wire) =>
      marked(input.itemId, input.watched, input.updatedAt),
    ...hub,
  })

const row = (view: ReturnType<typeof mount>, id: string) => view.getByTestId(`media-episode-${id}`)
const openSheet = async (view: ReturnType<typeof mount>, id: string): Promise<void> => {
  await waitFor(() => expect(row(view, id)).toBeTruthy())
  fireEvent.click(row(view, id).querySelector('[aria-label="Episode details and options"]')!)
}

beforeEach(() => {
  forgetStartPicks()
  useMediaPrefsStore.setState({ ...DEFAULT_MEDIA_PREFS, hydrated: true })
})
afterEach(cleanup)

describe('the episode sheet', () => {
  it('opens at once with what the row knows and fills in the rest', async () => {
    const view = mount({ 'mediaLibrary.getItemDetails': () => new Promise(() => undefined) })
    await openSheet(view, 'e1')
    const sheet = view.getByTestId('media-episode-sheet')
    expect(sheet.textContent).toContain('S01E01')
    expect(sheet.textContent).toContain('Part 1')
    expect(sheet.textContent).toContain('What happens in part 1.')
    await waitFor(() => expect(sheet.textContent).toContain('4K'))
    expect(sheet.textContent).toContain('HEVC')
    expect(sheet.textContent).toContain('HDR10')
    expect(sheet.textContent).toContain('5.1')
    expect(sheet.textContent).toContain('3.4 GB')
    expect(sheet.textContent).not.toContain('Directed by')
  })

  it('lists the credits, and no line for a fact nobody knows', async () => {
    const view = mount()
    await openSheet(view, 'e1')
    const sheet = view.getByTestId('media-episode-sheet')
    await waitFor(() => expect(sheet.textContent).toContain('Orla Penn'))
    expect(sheet.textContent).toContain('Ivo Marsh')
    expect(sheet.textContent).toContain('Tess Vale')
    expect(sheet.textContent).toContain('12+')
    expect(sheet.textContent).not.toContain('Air')
  })

  it('says that a read failed instead of showing the facts as absent', async () => {
    const view = mount({
      'mediaLibrary.getItemDetails': () => {
        throw new Error('down')
      },
    })
    await openSheet(view, 'e1')
    await waitFor(() => expect(view.getByTestId('media-episode-sheet-failed')).toBeTruthy())
  })

  it('opens from a long press, which a screen reader is offered by name', async () => {
    const view = mount()
    await waitFor(() => expect(row(view, 'e1')).toBeTruthy())
    const main = row(view, 'e1').querySelector('[role="button"], button')!
    expect(accessibilityActionsOf(main).map((a) => a.label)).toContain(
      'Episode details and options',
    )
    act(() => longPress(main))
    expect(view.getByTestId('media-episode-sheet')).toBeTruthy()
  })
})

describe('marking without a reload', () => {
  it('turns a wheel on the one row, then changes it in place', async () => {
    let answer: (v: Wire) => void = () => undefined
    const view = mount({
      'mediaLibrary.markWatched': () => new Promise<Wire>((resolve) => (answer = resolve)),
    })
    await openSheet(view, 'e1')
    fireEvent.click(view.getByTestId('media-episode-mark-watched'))
    expect(view.queryByTestId('media-episode-sheet')).toBeNull()
    await waitFor(() =>
      expect(row(view, 'e1').querySelector('[data-testid="media-poster-busy"]')).not.toBeNull(),
    )
    expect(row(view, 'e2').querySelector('[data-testid="media-poster-busy"]')).toBeNull()
    // the hub now says the same when the lists are re-read
    fakeHost.hub['mediaLibrary.listEpisodes'] = [
      episode(1, { progress: marked('e1', true) }),
      episode(2),
    ]
    await act(async () => answer(marked('e1', true)))
    await waitFor(() => expect(row(view, 'e1').textContent).toContain('Watched'))
    expect(row(view, 'e1').querySelector('[data-testid="media-poster-busy"]')).toBeNull()
    expect(view.queryByTestId('media-episodes-pending')).toBeNull()
    expect(view.queryByTestId('media-series-actions-pending')).toBeNull()
  })

  it('a failed mark ends the wheel, changes nothing and says so', async () => {
    const view = mount({
      'mediaLibrary.markWatched': () => {
        throw new Error('down')
      },
    })
    await openSheet(view, 'e1')
    fireEvent.click(view.getByTestId('media-episode-mark-watched'))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(view.queryByTestId('media-poster-busy')).toBeNull()
    expect(row(view, 'e1').textContent).not.toContain('Watched')
  })
})

describe('quick marks', () => {
  it('two episodes each get their own answer, in whatever order they come', async () => {
    const answers = new Map<unknown, () => void>()
    const view = mount({
      'mediaLibrary.markWatched': (input: Wire) =>
        new Promise<Wire>((resolve) =>
          answers.set(input.itemId, () => resolve(marked(input.itemId, input.watched))),
        ),
    })
    for (const id of ['e1', 'e2']) {
      await openSheet(view, id)
      fireEvent.click(view.getByTestId('media-episode-mark-watched'))
    }
    await waitFor(() => expect(view.getAllByTestId('media-poster-busy')).toHaveLength(2))
    fakeHost.hub['mediaLibrary.listEpisodes'] = [
      episode(1, { progress: marked('e1', true) }),
      episode(2, { progress: marked('e2', true) }),
    ]
    await act(async () => answers.get('e2')!())
    await act(async () => answers.get('e1')!())
    await waitFor(() => expect(row(view, 'e1').textContent).toContain('Watched'))
    expect(row(view, 'e2').textContent).toContain('Watched')
    expect(view.queryByTestId('media-poster-busy')).toBeNull()
  })

  it('mark then unmark of one item: the answer of the first, arriving last, is not applied', async () => {
    const answers: (() => void)[] = []
    let writer: MediaProgressWriter | null = null
    let shown: boolean | undefined
    let listed = false
    const Probe = (): null => {
      writer = useMediaProgressWriter()
      const rows = useEpisodes('sr1', 1).data
      listed = rows !== undefined
      shown = rows?.[0]?.progress?.watched
      return null
    }
    let reads = 0
    mountScreen(createElement(Probe), {
      // the re-read behind the page never answers: what is shown is what the marks left
      'mediaLibrary.listEpisodes': () =>
        reads++ === 0 ? [episode(1)] : new Promise(() => undefined),
      'mediaLibrary.markWatched': (input: Wire) =>
        new Promise<Wire>((resolve) =>
          answers.push(() => resolve(marked('e1', input.watched, input.updatedAt))),
        ),
    })
    await waitFor(() => expect(listed).toBe(true))
    const first = writer!.markWatched('e1', true)
    const second = writer!.markWatched('e1', false)
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(async () => answers[1]!())
    await act(async () => answers[0]!())
    await act(async () => {
      await Promise.all([first, second])
      // the cache tells its readers on the next tick
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(shown).toBe(false)
  })
})

describe('a mark that finishes the season on screen', () => {
  const second = [
    episode(1, { id: 'f1', seasonNumber: 2, title: 'Next 1' }),
    episode(2, { id: 'f2', seasonNumber: 2, title: 'Next 2' }),
  ]
  const seasons = (seen: number): readonly Wire[] => [
    { seasonNumber: 1, episodeCount: 2, watchedCount: seen, posterUrl: null },
    { seasonNumber: 2, episodeCount: 2, watchedCount: 0, posterUrl: null },
  ]
  const first = (seen: boolean): readonly Wire[] => [
    episode(1, { progress: marked('e1', true) }),
    episode(2, seen ? { progress: marked('e2', true) } : {}),
  ]

  /** Marks what is left of season 1, the second season's episodes not answering until asked to. */
  const finish = async (press: (view: ReturnType<typeof mount>) => Promise<void>) => {
    let answer: () => void = () => undefined
    const later = new Promise((done) => {
      answer = () => done(second)
    })
    const view = mount({
      'mediaLibrary.listSeasons': seasons(1),
      'mediaLibrary.listEpisodes': (input: Wire) =>
        input.seasonNumber === 1 ? first(false) : later,
    })
    expect(await view.findByText('Play S01E02')).toBeTruthy()
    fakeHost.hub['mediaLibrary.listSeasons'] = seasons(2)
    fakeHost.hub['mediaLibrary.listEpisodes'] = (input: Wire) =>
      input.seasonNumber === 1 ? first(true) : later
    await press(view)
    await waitFor(() => expect(row(view, 'e2').textContent).toContain('Watched'))
    // no loader while the next season is on its way
    expect(view.queryByTestId('media-series-actions-pending')).toBeNull()
    expect(view.queryByTestId('media-episodes-pending')).toBeNull()
    await act(async () => answer())
    expect(await view.findByText('Play S02E01')).toBeTruthy()
    // the season on screen stays where the person left it
    expect(row(view, 'e2')).toBeTruthy()
    expect(view.queryByTestId('media-episode-f1')).toBeNull()
  }

  it('after the last episode: Play offers the next season, the list does not move', async () => {
    await finish(async (view) => {
      await openSheet(view, 'e2')
      fireEvent.click(view.getByTestId('media-episode-mark-watched'))
    })
  })

  it('after "mark season watched": the same', async () => {
    await finish(async (view) => {
      await waitFor(() => expect(row(view, 'e1')).toBeTruthy())
      fireEvent.click(view.getByTestId('media-series-menu-button'))
      fireEvent.click(view.getByTestId('media-menu-season-watched'))
    })
  })
})

describe('the one menu of the page', () => {
  it('is the only place for the marks of a season: no button for them on the page', async () => {
    const view = mount()
    await waitFor(() => expect(row(view, 'e1')).toBeTruthy())
    expect(view.queryByRole('button', { name: /mark season/i })).toBeNull()
  })

  it('holds the marks of the series and of the season shown, and the bar has none', async () => {
    const view = mount()
    await waitFor(() => expect(view.getByTestId('media-series-menu-button')).toBeTruthy())
    expect(fakeHost.header?.actions?.map((a) => a.id) ?? []).not.toContain('media-series-menu')
    await waitFor(() => expect(row(view, 'e1')).toBeTruthy())
    fireEvent.click(view.getByTestId('media-series-menu-button'))
    const sheet = view.getByTestId('media-watch-sheet')
    expect(sheet.textContent).toContain('Whole series')
    expect(sheet.textContent).toContain('Season 1')
    fireEvent.click(view.getByTestId('media-menu-season-watched'))
    await waitFor(() =>
      expect(fakeHost.mutations.filter((m) => m.method === 'markWatched')).toHaveLength(2),
    )
  })
})

describe('what the answer of a mark changes in the cache', () => {
  const root = ['plugin', 'media'] as const
  const progress = {
    itemId: 'e1',
    positionMs: 10,
    durationMs: 10,
    watched: true,
    updatedAt: 2,
    device: null,
  }
  const seeded = (): QueryClient => {
    const client = new QueryClient()
    client.setQueryData(
      [...root, 'episodes', 'sr1', 1, 'en'],
      [{ ...episode(1) }, { ...episode(2) }],
    )
    client.setQueryData(
      [...root, 'seasons', 'sr1'],
      [{ seasonNumber: 1, episodeCount: 2, watchedCount: 0 }],
    )
    client.setQueryData(
      [...root, 'continue', 'en'],
      [{ item: episode(1), progress, upNext: false }],
    )
    client.setQueryData([...root, 'item', 'e1', 'en'], { ...episode(1) })
    return client
  }

  it('the row, the season count, the item and Continue watching; other rows are the same object', () => {
    const client = seeded()
    const before = client.getQueryData<readonly Wire[]>([...root, 'episodes', 'sr1', 1, 'en'])!
    applyItemMark(client, root, progress)
    const after = client.getQueryData<readonly Wire[]>([...root, 'episodes', 'sr1', 1, 'en'])!
    expect(after[0]!.progress).toEqual(progress)
    expect(after[1]).toBe(before[1])
    expect(client.getQueryData([...root, 'seasons', 'sr1'])).toEqual([
      { seasonNumber: 1, episodeCount: 2, watchedCount: 1 },
    ])
    expect(client.getQueryData([...root, 'continue', 'en'])).toEqual([])
    expect(client.getQueryData<Wire>([...root, 'item', 'e1', 'en'])!.progress).toEqual(progress)
    applyItemMark(client, root, progress)
    expect(client.getQueryData([...root, 'seasons', 'sr1'])).toEqual([
      { seasonNumber: 1, episodeCount: 2, watchedCount: 1 },
    ])
  })

  it('the last mark of an item wins: an older answer is not the latest turn', () => {
    const pending = markPendingOf(new QueryClient())
    const first = pending.turn('e1')
    const second = pending.turn('e1')
    expect(pending.isLatest('e1', first)).toBe(false)
    expect(pending.isLatest('e1', second)).toBe(true)
    const release = pending.hold('e1')
    const other = pending.hold('e1')
    release()
    release()
    expect(pending.busy('e1')).toBe(true)
    other()
    expect(pending.busy('e1')).toBe(false)
  })
})
