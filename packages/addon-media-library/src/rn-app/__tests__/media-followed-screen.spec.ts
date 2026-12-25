// @vitest-environment jsdom
/** The page of a followed title: what it shows, what can be done with it, and what a failed read leaves. */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MediaFollowedScreen } from '../MediaFollowedScreen.js'
import type { TitleKind } from '../media-catalogue.js'
import { MediaFrameProvider } from '../media-frame.js'
import { fakeHost, type FakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { Platform, windowSize } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

afterEach(() => {
  cleanup()
  Platform.OS = 'ios'
  windowSize.width = 390
})

const SERIES = {
  kind: 'series',
  id: 'f1',
  title: 'Cinder Bay',
  tmdbId: 7,
  year: 2023,
  createdAt: 1,
  libraryItemId: 'lib-7',
  posterPath: null,
  catalogRefreshedAt: 5,
  fromSeason: 1,
  missingCount: 3,
  seasonCount: 3,
  airedCount: 6,
  ended: false,
  nextAirDate: null,
}
const MOVIE = {
  kind: 'movie',
  id: 'm1',
  title: 'Low Tide',
  tmdbId: 9,
  year: 2025,
  createdAt: 1,
  libraryItemId: null,
  posterPath: null,
  catalogRefreshedAt: 5,
  releaseDate: '2020-11-12',
  hasFile: false,
}
const ep = (season: number, episode: number, hasFile: boolean, airDate = '2020-01-01') => ({
  season,
  episode,
  absolute: null,
  title: `Part ${episode}`,
  airDate,
  hasFile,
})
const EPISODES = [
  ep(1, 1, true),
  ep(2, 1, true),
  ep(2, 2, false),
  ep(3, 1, true),
  ep(3, 2, false),
  ep(3, 3, false),
  ep(3, 4, false, '2099-01-01'),
]
const refuse: HubAnswer = () => {
  throw new Error('no answer')
}
const silent: HubAnswer = () => new Promise(() => undefined)
function held(): { readonly answer: HubAnswer; readonly give: (value: unknown) => void } {
  let give: (value: unknown) => void = () => undefined
  const later = new Promise<unknown>((done) => {
    give = done
  })
  return { answer: () => later, give: (value) => give(value) }
}
const open = (
  hub: Record<string, HubAnswer> = {},
  title: { readonly kind: TitleKind; readonly tmdbId: number } = { kind: 'series', tmdbId: 7 },
  tweak: (host: FakeHost) => void = () => undefined,
) =>
  mountScreen(
    createElement(MediaFollowedScreen, title),
    Object.fromEntries(
      Object.entries({
        listFollowed: [SERIES, MOVIE],
        calendar: [],
        followEpisodes: EPISODES,
        ...hub,
      }).map(([method, answer]) => [`mediaLibrary.${method}`, answer]),
    ),
    tweak,
  )
const MOVIE_PAGE = { kind: 'movie', tmdbId: 9 } as const
const sent = (method: string) => fakeHost.mutations.filter((m) => m.method === method)
const rows = (): readonly (string | null)[] =>
  screen
    .queryAllByTestId(/^media-episode-/)
    .map((row) => (row.getAttribute('data-testid') ?? '').replace('media-episode-', ''))

describe('a series', () => {
  it('says how much of it is here, missing and to come, and opens on what is missing now', async () => {
    open()
    const counts = within(await screen.findByTestId('media-followed-counts'))
    expect(counts.getByLabelText('In the library: 3')).toBeTruthy()
    expect(counts.getByLabelText('Missing: 3')).toBeTruthy()
    expect(counts.getByLabelText('Coming: 1')).toBeTruthy()
    expect(screen.getByText('Series · 2023 · 3 seasons')).toBeTruthy()
    // the third season only, and nothing of it that is already here
    expect(rows()).toEqual(['3-2', '3-3', '3-4'])
    expect(within(screen.getByTestId('media-season-3')).getByText('1 of 4 in the library'))
    expect(fakeHost.header).toMatchObject({ title: 'Cinder Bay' })
  })

  it('a season opens and closes, and shows what the library holds when asked', async () => {
    open()
    fireEvent.click(await screen.findByTestId('media-season-3'))
    expect(rows()).toEqual([])
    fireEvent.click(screen.getByTestId('media-season-2'))
    expect(rows()).toEqual(['2-2'])
    fireEvent.click(screen.getByText('Also show the 1 episode in the library'))
    expect(rows()).toEqual(['2-1', '2-2'])
    fireEvent.click(screen.getByText('Hide the 1 episode in the library'))
    expect(rows()).toEqual(['2-2'])
    // a season that is all here has only that to show
    fireEvent.click(screen.getByTestId('media-season-1'))
    expect(rows()).toEqual(['2-2', '1-1'])
    expect(screen.queryByTestId('media-season-1-held')).toBeNull()
  })

  it('on a computer the newest seasons that lack something are open, in a card with its count', async () => {
    Platform.OS = 'web'
    windowSize.width = 1440
    mountScreen(
      createElement(
        MediaFrameProvider,
        { initial: 'catalogue', onRoot: () => undefined, onSettings: () => undefined },
        createElement(MediaFollowedScreen, { kind: 'series', tmdbId: 7 }),
      ),
      {
        'mediaLibrary.listFollowed': [SERIES],
        'mediaLibrary.calendar': [],
        'mediaLibrary.followEpisodes': EPISODES,
      },
    )
    await screen.findByTestId('media-followed-seasons')
    expect(rows()).toEqual(['3-2', '3-3', '3-4', '2-2'])
    expect(screen.getByText('6 out · 1 coming')).toBeTruthy()
  })

  it('a series that lacks everything opens on a few rows of its newest seasons, and shows all on request', async () => {
    Platform.OS = 'web'
    windowSize.width = 1440
    const all = Array.from({ length: 30 }, (_, s) =>
      Array.from({ length: 25 }, (_, e) => ep(s + 1, e + 1, false)),
    ).flat()
    mountScreen(
      createElement(
        MediaFrameProvider,
        { initial: 'catalogue', onRoot: () => undefined, onSettings: () => undefined },
        createElement(MediaFollowedScreen, { kind: 'series', tmdbId: 7 }),
      ),
      {
        'mediaLibrary.listFollowed': [SERIES],
        'mediaLibrary.calendar': [],
        'mediaLibrary.followEpisodes': all,
      },
    )
    await screen.findByTestId('media-followed-seasons')
    expect(rows()).toHaveLength(3 * 8)
    expect(rows().at(-1)).toBe('28-8')
    fireEvent.click(screen.getByTestId('media-season-30-all'))
    expect(rows().filter((id) => id?.startsWith('30-'))).toHaveLength(25)
    expect(rows()).toHaveLength(25 + 2 * 8)
    expect(screen.getAllByText('Show all 25')).toHaveLength(2)
  })

  it('says that following downloads nothing', async () => {
    open()
    expect(await screen.findByText(/By itself it does not download anything/)).toBeTruthy()
  })

  it('when the calendar cannot be read it says the next episode is not known, and reads it again', async () => {
    let up = false
    open({
      listFollowed: [{ ...SERIES, nextAirDate: '2099-01-01' }],
      calendar: () => {
        if (!up) throw new Error('no answer')
        return [
          {
            kind: 'series',
            followId: 'f1',
            seriesTitle: 'Cinder Bay',
            season: 3,
            episode: 4,
            title: null,
            airDate: '2099-01-01',
            hasFile: false,
          },
        ]
      },
    })
    await screen.findByText('The next episode could not be read.')
    up = true
    fireEvent.click(screen.getByTestId('media-followed-next-unread-retry'))
    await screen.findByText(/next: S03E04/)
    expect(screen.queryByTestId('media-followed-next-unread')).toBeNull()
  })

  it('an unread calendar is not mentioned where no next episode is left out', async () => {
    open({ calendar: refuse })
    await screen.findByTestId('media-followed-seasons')
    expect(screen.queryByTestId('media-followed-next-unread')).toBeNull()
  })

  it('the seasons it is not followed from are named and cannot be opened', async () => {
    open({ listFollowed: [{ ...SERIES, fromSeason: 3 }] })
    expect(await screen.findByText('Seasons 1–2')).toBeTruthy()
    expect(screen.queryByTestId('media-season-2')).toBeNull()
    expect(screen.getByLabelText('Missing: 2')).toBeTruthy()
  })

  it('when the episodes cannot be read what can be done is still there, and they are asked again', async () => {
    let up = false
    open({
      followEpisodes: () => {
        if (!up) throw new Error('no answer')
        return EPISODES
      },
    })
    await screen.findByText('The episodes could not be loaded')
    expect(screen.queryByTestId('media-followed-counts')).toBeNull()
    fireEvent.click(screen.getByTestId('media-follow-open'))
    expect(fakeHost.navCalls.at(-1)?.args[0]).toBe('Series')
    up = true
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByTestId('media-followed-seasons')
  })

  it('while they are read nothing is counted, and nothing is called missing', async () => {
    open({ followEpisodes: silent })
    await screen.findByText('Cinder Bay')
    expect(screen.queryByTestId('media-followed-counts')).toBeNull()
    expect(screen.getByTestId('media-catalogue-loading')).toBeTruthy()
  })

  it('just followed, it says the episodes are not read yet and does not ask for them', async () => {
    let asked = 0
    open({
      listFollowed: [{ ...SERIES, catalogRefreshedAt: null, libraryItemId: null, missingCount: 0 }],
      followEpisodes: () => {
        asked += 1
        return []
      },
    })
    await screen.findByText('Episodes not read yet')
    expect(screen.queryByTestId('media-followed-counts')).toBeNull()
    expect(screen.queryByTestId('media-follow-open')).toBeNull()
    expect(asked).toBe(0)
  })
})

describe('a movie', () => {
  it('has no episodes: it says when it came out and that following downloads nothing', async () => {
    let asked = 0
    open(
      {
        followEpisodes: () => {
          asked += 1
          return []
        },
      },
      MOVIE_PAGE,
    )
    await screen.findByText(/^Out since .*2020\. Not in the library yet\.$/)
    expect(screen.getByText(/By itself it does not download anything/)).toBeTruthy()
    expect(screen.queryByTestId('media-follow-seasons')).toBeNull()
    expect(screen.queryByTestId('media-follow-open')).toBeNull()
    expect(asked).toBe(0)
  })
})

describe('what can be done', () => {
  const back = (): number => fakeHost.navCalls.filter((c) => c.method === 'goBack').length

  it('it is let go only after a yes, and the page is left on the hub’s answer', async () => {
    const write = held()
    let list: readonly unknown[] = [SERIES]
    open({ listFollowed: () => list, unfollow: write.answer })
    fireEvent.click(await screen.findByTestId('media-follow-stop'))
    await waitFor(() => expect(sent('unfollow').map((m) => m.input)).toEqual([{ id: 'f1' }]))
    expect(fakeHost.confirms.map((c) => c.title)).toEqual(['Stop following “Cinder Bay”?'])
    expect(back()).toBe(0)
    list = []
    write.give({ removed: true })
    await waitFor(() => expect(back()).toBe(1))
    // on its way out the page is still the title's
    expect(screen.queryByText('You do not follow this title')).toBeNull()
    expect(screen.getByText('Cinder Bay')).toBeTruthy()
  })

  it('let go by the hub without an answer, it is not shown as followed once the list lacks it', async () => {
    let list: readonly unknown[] = [SERIES]
    open({
      listFollowed: () => list,
      unfollow: () => {
        list = []
        throw new Error('timed out')
      },
    })
    fireEvent.click(await screen.findByTestId('media-follow-stop'))
    await screen.findByText('You do not follow this title')
    expect(fakeHost.notices).toHaveLength(1)
    expect(screen.queryByTestId('media-follow-stop')).toBeNull()
    expect(back()).toBe(0)
  })

  it('stays after a no, and after a refusal', async () => {
    open({ unfollow: refuse }, undefined, (host) => {
      host.confirmAnswer = false
    })
    fireEvent.click(await screen.findByTestId('media-follow-stop'))
    await waitFor(() => expect(fakeHost.confirms).toHaveLength(1))
    expect(sent('unfollow')).toEqual([])
    fakeHost.confirmAnswer = true
    fireEvent.click(screen.getByTestId('media-follow-stop'))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(back()).toBe(0)
  })

  it('is followed from another season with the same call, and its episodes are read again', async () => {
    let asked = 0
    let list: readonly unknown[] = [SERIES]
    open({
      listFollowed: () => list,
      followEpisodes: () => {
        asked += 1
        return EPISODES
      },
      follow: () => {
        list = [{ ...SERIES, fromSeason: 2 }]
        return list[0]
      },
    })
    fireEvent.click(await screen.findByTestId('media-follow-seasons'))
    fireEvent.click(await screen.findByTestId('media-follow-season-2'))
    await screen.findByText('You follow from season 2')
    expect(sent('follow').map((m) => m.input)).toEqual([
      { kind: 'series', tmdbId: 7, fromSeason: 2 },
    ])
    await waitFor(() => expect(asked).toBe(2))
  })

  it('nothing more can be written while the hub has not answered', async () => {
    open({ follow: silent })
    fireEvent.click(await screen.findByTestId('media-follow-seasons'))
    fireEvent.click(await screen.findByTestId('media-follow-season-2'))
    await screen.findByText('One moment…')
    expect(screen.getByTestId('media-follow-stop')).toHaveProperty('disabled', true)
    // what writes nothing still works
    expect(screen.getByTestId('media-follow-open')).toHaveProperty('disabled', false)
  })
})

describe('opened by a link', () => {
  it('a title nobody follows says so, only once the hub answered', async () => {
    const list = held()
    open({ listFollowed: list.answer })
    expect(screen.getByTestId('media-followed-loading')).toBeTruthy()
    expect(screen.queryByText('You do not follow this title')).toBeNull()
    list.give([MOVIE])
    await screen.findByText('You do not follow this title')
  })

  it('a movie with the number of a series is not that series', async () => {
    open({}, { kind: 'movie', tmdbId: 7 })
    await screen.findByText('You do not follow this title')
  })

  it('a list that cannot be read is not "you do not follow it"', async () => {
    open({ listFollowed: refuse })
    await screen.findByText('Could not load the titles you follow')
    expect(screen.queryByText('You do not follow this title')).toBeNull()
  })

  it('a person the hub refuses is told whom to ask', async () => {
    open({
      listFollowed: () => {
        throw Object.assign(new Error('Admin required'), { data: { code: 'FORBIDDEN' } })
      },
    })
    await screen.findByText('The catalogue is for administrators')
  })
})
