// @vitest-environment jsdom
/** The Catalogue section on screen: where it is offered, what a failed read looks like, and its writes. */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MediaBrowseRoot } from '../MediaBrowseRoot.js'
import { MediaCatalogueScreen } from '../MediaCatalogueScreen.js'
import { forgetSection } from '../media-frame.js'
import type { MediaSection } from '../media-routes.js'
import { fakeHost, type FakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { restoredSections, setKitMaxAppSections } from './host-stubs/viewer-kit.js'
import { mountScreen } from './mount.js'

beforeEach(() => forgetSection())
afterEach(() => {
  cleanup()
  restoredSections.clear()
  setKitMaxAppSections(undefined)
})

const LATER = { timeout: 3000 }
const FOLLOWED = {
  kind: 'series',
  id: 'f1',
  title: 'Cinder Bay',
  tmdbId: 7,
  year: 2030,
  createdAt: 1,
  libraryItemId: null,
  posterPath: null,
  catalogRefreshedAt: 5,
  fromSeason: 1,
  missingCount: 0,
  seasonCount: 0,
  airedCount: 0,
  ended: false,
  nextAirDate: null,
}
const HIT = {
  tmdbId: 7,
  title: 'Cinder Bay',
  year: null,
  overview: null,
  posterPath: null,
  followed: false,
}

const refuse =
  (message = 'no answer'): HubAnswer =>
  () => {
    throw new Error(message)
  }
/** An answer given when the spec says so. */
function held(): { readonly answer: HubAnswer; readonly give: (value: unknown) => void } {
  let give: (value: unknown) => void = () => undefined
  const later = new Promise<unknown>((done) => {
    give = done
  })
  return { answer: () => later, give: (value) => give(value) }
}
/** The hub's refusal as the client hands it over: the code is beside the message, not in it. */
const forbid = (): never => {
  throw Object.assign(new Error('Admin required'), { data: { code: 'FORBIDDEN' } })
}
const admin = (host: FakeHost): void => {
  host.isAdmin = true
}
const open = (hub: Record<string, HubAnswer>, tweak = admin) =>
  mountScreen(
    createElement(MediaCatalogueScreen),
    Object.fromEntries(
      Object.entries({
        listFollowed: [],
        calendar: [],
        searchSeries: [],
        lookupMovies: [],
        ...hub,
      }).map(([method, answer]) => [`mediaLibrary.${method}`, answer]),
    ),
    tweak,
  )
const search = (value: string): void => {
  fireEvent.change(screen.getByTestId('media-catalogue-search'), { target: { value } })
}
const sent = (method: string) => fakeHost.mutations.filter((m) => m.method === method)
const tab = (name: string): void => void fireEvent.click(screen.getByRole('tab', { name }))

describe('where the Catalogue is offered', () => {
  const root = (section: MediaSection) =>
    createElement(MediaBrowseRoot, { route: { params: { section } } })

  it('an older viewer has four sections, and a link to the Catalogue opens Home', async () => {
    mountScreen(root('catalogue'), {}, admin)
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Home' }))
    expect(fakeHost.appSections?.ids).toEqual(['home', 'series', 'movies', 'videos'])
  })

  it('with room for five it is the fifth, and Settings is the kit action of every section', async () => {
    setKitMaxAppSections(5)
    mountScreen(root('catalogue'), {}, admin)
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Catalogue' }))
    expect(fakeHost.appSections?.ids).toEqual(['home', 'series', 'movies', 'videos', 'catalogue'])
    for (const name of ['Home', 'Series', 'Movies', 'Videos', 'Catalogue']) {
      tab(name)
      await waitFor(() => expect(fakeHost.header).toMatchObject({ title: name }))
      expect(fakeHost.header?.actions?.map((a) => a.id)).toEqual(['media-search', 'app-settings'])
    }
  })

  it('with room for six entries Settings is in the bar, and no section has a button for it', async () => {
    setKitMaxAppSections(6)
    mountScreen(root('home'), {}, admin)
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Home' }))
    expect(screen.getAllByRole('tab').map((e) => e.textContent)).toEqual([
      'Home',
      'Series',
      'Movies',
      'Videos',
      'Catalogue',
      'Settings',
    ])
    for (const name of ['Series', 'Movies', 'Videos', 'Catalogue', 'Home']) {
      tab(name)
      await waitFor(() => expect(fakeHost.header).toMatchObject({ title: name }))
      expect(fakeHost.header?.actions?.map((a) => a.id)).toEqual(['media-search'])
    }
    tab('Settings')
    expect(await screen.findByText('Play the next episode automatically')).toBeTruthy()
    // the kit's page has its own bar: no section keeps the shell's behind it
    await waitFor(() => expect(fakeHost.header).toBeNull())
  })

  it('Settings left open in the bar is what Media opens on, and a link to a section still wins', async () => {
    setKitMaxAppSections(6)
    mountScreen(root('home'), {}, admin)
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Home' }))
    tab('Settings')
    cleanup()
    mountScreen(root('home'), {}, admin)
    expect(await screen.findByText('Play the next episode automatically')).toBeTruthy()
    cleanup()
    mountScreen(root('movies'), {}, admin)
    await waitFor(() => expect(fakeHost.header).toMatchObject({ title: 'Movies' }))
  })
})

describe('who may use it', () => {
  const REFUSED = 'The catalogue is for administrators'
  const unconfirmed = (): void => undefined

  it('a person the hub refuses is told whom to ask, and only the first list was asked for', async () => {
    const asked: string[] = []
    const note =
      (method: string): HubAnswer =>
      () => {
        asked.push(method)
        return forbid()
      }
    open({ listFollowed: note('listFollowed'), calendar: note('calendar') }, unconfirmed)
    expect(screen.queryByText(REFUSED)).toBeNull()
    await screen.findByText(REFUSED)
    expect(screen.queryByTestId('media-catalogue-search')).toBeNull()
    expect(asked).toEqual(['listFollowed'])
  })

  it('an administrator not confirmed yet sees it load, then the catalogue, never the refusal', async () => {
    const list = held()
    open({ listFollowed: list.answer }, unconfirmed)
    expect(screen.getByTestId('media-catalogue-loading')).toBeTruthy()
    expect(screen.queryByText(REFUSED)).toBeNull()
    list.give([FOLLOWED])
    await screen.findByTestId('media-followed-series:7')
    expect(screen.getByTestId('media-catalogue-search')).toBeTruthy()
    expect(screen.queryByText(REFUSED)).toBeNull()
  })

  it('confirmed while the list is still read, the catalogue is there at once', () => {
    const view = open({ listFollowed: held().answer }, unconfirmed)
    expect(screen.queryByTestId('media-catalogue-search')).toBeNull()
    fakeHost.isAdmin = true
    view.again()
    expect(screen.getByTestId('media-catalogue-search')).toBeTruthy()
  })

  it('a hub that does not answer is not a refusal: it says so and can be asked again', async () => {
    let up = false
    const flaky: HubAnswer = () => {
      if (!up) throw new Error('no answer')
      return []
    }
    open({ listFollowed: flaky }, unconfirmed)
    await screen.findByText('Could not load the titles you follow')
    expect(screen.queryByText(REFUSED)).toBeNull()
    up = true
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('You do not follow anything yet')
  })
})

describe('a list that could not be read', () => {
  it('is said to be so on each tab, never "nothing", and is read again on request', async () => {
    let up = false
    const flaky: HubAnswer = () => {
      if (!up) throw new Error('no answer')
      return []
    }
    open({ listFollowed: flaky, calendar: flaky })
    await screen.findByText('Could not load the titles you follow')
    expect(screen.queryByText('You do not follow anything yet')).toBeNull()
    tab('Calendar')
    await screen.findByText('Could not load the calendar')
    expect(screen.queryByText(/Nothing announced/)).toBeNull()
    up = true
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText(/Nothing announced/)
  })

  it('a hub without the method answers nothing, and that is not an empty list', async () => {
    open({ listFollowed: null })
    await screen.findByText('Could not load the titles you follow')
  })

  it('an older "nothing" is not repeated once a later read failed', async () => {
    let up = true
    const list: HubAnswer = () => {
      if (!up) throw new Error('no answer')
      return []
    }
    open({ listFollowed: list, searchSeries: [HIT], follow: refuse() })
    await screen.findByText('You do not follow anything yet')
    up = false
    search('cinder')
    fireEvent.click(await screen.findByTestId('media-follow-series:7', undefined, LATER))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    search('')
    await screen.findByText('Could not load the titles you follow')
    expect(screen.queryByText('You do not follow anything yet')).toBeNull()
  })

  it('while it is read there are shadows, not "nothing"', async () => {
    const list = held()
    open({ listFollowed: list.answer })
    expect(screen.getByTestId('media-catalogue-loading')).toBeTruthy()
    list.give([])
    await screen.findByText('You do not follow anything yet')
  })

  it('one failed search leaves the other, and is not "no results"', async () => {
    open({ searchSeries: refuse(), lookupMovies: [] })
    search('cinder')
    await screen.findByText('Could not search', { exact: false }, LATER)
    expect(screen.queryByText(/Nothing found/)).toBeNull()
  })

  it('without a key for the online database the search says what is needed', async () => {
    open({
      searchSeries: refuse('tmdb-not-configured'),
      lookupMovies: refuse('tmdb-not-configured'),
    })
    search('cinder')
    await screen.findByText(/add the TMDB key/, undefined, LATER)
  })
})

describe('following', () => {
  it('two taps follow once; it is done only when the hub says so, and then waits for its first episode', async () => {
    const write = held()
    let list: readonly unknown[] = []
    open({ listFollowed: () => list, searchSeries: [HIT], follow: write.answer })
    search('cinder')
    const button = await screen.findByTestId('media-follow-series:7', undefined, LATER)
    fireEvent.click(button)
    fireEvent.click(button)
    await screen.findByText('One moment…')
    fireEvent.click(screen.getByTestId('media-follow-series:7'))
    expect(sent('follow').map((m) => m.input)).toEqual([{ kind: 'series', tmdbId: 7 }])
    const row = within(screen.getByTestId('media-hit-series:7'))
    expect(row.queryByText('Following')).toBeNull()
    list = [FOLLOWED]
    write.give(FOLLOWED)
    await row.findByText('Following')
    search('')
    const followed = within(await screen.findByTestId('media-followed-series:7'))
    expect(followed.getByText('Series · waiting for the first episode, no date yet')).toBeTruthy()
    expect(followed.getByText('Waiting')).toBeTruthy()
  })

  it('a follow the hub confirmed stays shown when the list cannot be read again after it', async () => {
    let up = true
    const list: HubAnswer = () => {
      if (!up) throw new Error('no answer')
      return []
    }
    open({ listFollowed: list, searchSeries: [HIT], follow: FOLLOWED })
    await screen.findByText('You do not follow anything yet')
    up = false
    search('cinder')
    fireEvent.click(await screen.findByTestId('media-follow-series:7', undefined, LATER))
    await within(screen.getByTestId('media-hit-series:7')).findByText('Following')
    search('')
    expect(await screen.findByTestId('media-followed-series:7')).toBeTruthy()
  })

  it.each([
    ['refused', refuse()],
    ['answered with nothing', null],
    ['answered with another title', { ...FOLLOWED, tmdbId: 8 }],
  ])('a follow %s is not shown as done, says so, and can be tried again', async (_, answer) => {
    open({ searchSeries: [HIT], follow: answer })
    search('cinder')
    fireEvent.click(await screen.findByTestId('media-follow-series:7', undefined, LATER))
    await waitFor(() =>
      expect(fakeHost.notices.map((n) => n.title)).toEqual([
        'Could not confirm that you follow “Cinder Bay”. Try again.',
      ]),
    )
    const row = within(screen.getByTestId('media-hit-series:7'))
    expect(await row.findByText('Follow')).toBeTruthy()
    expect(row.queryByText('Following')).toBeNull()
  })

  it('a movie and a series with the same number are two titles', async () => {
    open({ listFollowed: [FOLLOWED], searchSeries: [HIT], lookupMovies: [HIT] })
    search('cinder')
    await screen.findByTestId('media-follow-movie:7', undefined, LATER)
    expect(screen.queryByTestId('media-follow-series:7')).toBeNull()
  })
})

describe('a followed title', () => {
  const stop = async (): Promise<void> => {
    fireEvent.click(await screen.findByTestId('media-followed-series:7'))
    fireEvent.click(await screen.findByTestId('media-follow-stop'))
  }

  it('is let go only after a yes, and leaves the list on the hub’s answer', async () => {
    const write = held()
    let list: readonly unknown[] = [FOLLOWED]
    open({ listFollowed: () => list, unfollow: write.answer })
    await stop()
    await waitFor(() => expect(sent('unfollow').map((m) => m.input)).toEqual([{ id: 'f1' }]))
    expect(fakeHost.confirms.map((c) => c.title)).toEqual(['Stop following “Cinder Bay”?'])
    expect(screen.getByTestId('media-followed-series:7')).toBeTruthy()
    list = []
    write.give({ removed: true })
    await screen.findByText('You do not follow anything yet')
  })

  it('stays after a no, and after a refusal', async () => {
    open({ listFollowed: [FOLLOWED], unfollow: refuse() }, (host) => {
      host.isAdmin = true
      host.confirmAnswer = false
    })
    await stop()
    await waitFor(() => expect(fakeHost.confirms).toHaveLength(1))
    expect(sent('unfollow')).toEqual([])
    fakeHost.confirmAnswer = true
    await stop()
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(screen.getByTestId('media-followed-series:7')).toBeTruthy()
  })

  it('is followed from another season with the same call, the season in it', async () => {
    const list = [{ ...FOLLOWED, seasonCount: 3 }]
    open({ listFollowed: list, follow: { ...FOLLOWED, fromSeason: 2 } })
    fireEvent.click(await screen.findByTestId('media-followed-series:7'))
    fireEvent.click(await screen.findByTestId('media-follow-seasons'))
    fireEvent.click(await screen.findByTestId('media-follow-season-2'))
    await waitFor(() =>
      expect(sent('follow').map((m) => m.input)).toEqual([
        { kind: 'series', tmdbId: 7, fromSeason: 2 },
      ]),
    )
  })
})

describe('the titles and what they lack', () => {
  const title = (tmdbId: number, name: string, over = {}): unknown => ({
    ...FOLLOWED,
    id: `f${tmdbId}`,
    tmdbId,
    title: name,
    seasonCount: 3,
    airedCount: 20,
    ...over,
  })
  const airing = (followId: string, episode: number): unknown => ({
    kind: 'series',
    followId,
    seriesTitle: 'x',
    season: 3,
    episode,
    title: null,
    airDate: '2099-01-01',
    hasFile: false,
  })
  const LIST = [
    title(1, 'Amber Station', { missingCount: 3, nextAirDate: '2099-01-01' }),
    title(2, 'Border Line'),
    title(3, 'Cold Harbour', { missingCount: 1 }),
  ]
  const only = (): void => void fireEvent.click(screen.getByText(/^With missing/))
  const names = (): readonly (string | undefined)[] =>
    screen
      .queryAllByTestId(/^media-followed-/)
      .map((row) => /^[A-Z][a-z]+ [A-Z][a-z]+/.exec(row.textContent ?? '')?.[0])

  it('has two tabs, says how many it follows, and what each one brings next', async () => {
    open({ listFollowed: LIST, calendar: [airing('f1', 6)] })
    const row = within(await screen.findByTestId('media-followed-series:1'))
    await row.findByText(/next: S03E06/)
    expect(row.getByText('3 missing')).toBeTruthy()
    expect(screen.getAllByRole('tab').map((e) => e.textContent)).toEqual(['Titles', 'Calendar'])
    expect(screen.getByText('3 titles')).toBeTruthy()
  })

  it('“With missing” counts the titles that lack something, shows only them, and lets go', async () => {
    open({ listFollowed: LIST })
    await screen.findByText('With missing 2')
    only()
    expect(names()).toEqual(['Amber Station', 'Cold Harbour'])
    expect(screen.getByText('2 of 3 titles')).toBeTruthy()
    only()
    expect(names()).toEqual(['Amber Station', 'Border Line', 'Cold Harbour'])
  })

  it('with nothing missing it says so and offers all the titles', async () => {
    open({ listFollowed: [LIST[1]] })
    await screen.findByText('With missing 0')
    only()
    expect(screen.getByText('Nothing is missing')).toBeTruthy()
    expect(screen.getByText('Everything that is out is in your library.')).toBeTruthy()
    fireEvent.click(screen.getByText('Show all titles'))
    expect(names()).toEqual(['Border Line'])
  })

  it('does not say that everything is there while a title was never read', async () => {
    open({ listFollowed: [LIST[1], title(4, 'Dry River', { catalogRefreshedAt: null })] })
    await screen.findByText('With missing 0')
    only()
    expect(screen.getByText('Nothing is missing')).toBeTruthy()
    expect(screen.queryByText('Everything that is out is in your library.')).toBeNull()
  })

  it('has no filter while nothing is followed', async () => {
    open({})
    await screen.findByText('You do not follow anything yet')
    expect(screen.queryByText(/^With missing/)).toBeNull()
  })

  it('when the next releases cannot be read the titles stay, a line says so and reads them again', async () => {
    let up = false
    open({
      listFollowed: LIST,
      calendar: () => {
        if (!up) throw new Error('no answer')
        return [airing('f1', 6)]
      },
    })
    await screen.findByTestId('media-catalogue-next-unread')
    const row = within(screen.getByTestId('media-followed-series:1'))
    expect(row.queryByText(/next/)).toBeNull()
    up = true
    fireEvent.click(screen.getByTestId('media-catalogue-next-unread-retry'))
    await row.findByText(/next: S03E06/)
    expect(screen.queryByTestId('media-catalogue-next-unread')).toBeNull()
  })
})
