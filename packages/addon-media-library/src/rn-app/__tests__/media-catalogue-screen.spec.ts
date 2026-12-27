// @vitest-environment jsdom
/** The Catalogue section on screen: where it is offered, what a failed read looks like, and its writes. */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MediaBrowseRoot } from '../MediaBrowseRoot.js'
import { MediaCatalogueScreen } from '../MediaCatalogueScreen.js'
import { forgetSection } from '../media-frame.js'
import type { MediaSection } from '../media-routes.js'
import { imageSources } from './host-stubs/expo-image.js'
import { fakeHost, type FakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import {
  restoredSections,
  setKitFuzzySearch,
  setKitMaxAppSections,
} from './host-stubs/viewer-kit.js'
import { mountScreen } from './mount.js'

beforeEach(() => forgetSection())
afterEach(() => {
  cleanup()
  restoredSections.clear()
  setKitMaxAppSections(undefined)
  setKitFuzzySearch(undefined)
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
        listCollections: [],
        searchCollections: [],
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

it('a followed title opens its page', async () => {
  open({ listFollowed: [FOLLOWED] })
  fireEvent.click(await screen.findByTestId('media-followed-series:7'))
  expect(fakeHost.navCalls).toEqual([
    { method: 'push', args: ['Followed', { kind: 'series', tmdbId: 7 }] },
  ])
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
  const airing = (followId: string, episode: number) => ({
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

  it('a row is read out with what its pill says, in both lists', async () => {
    open({
      listFollowed: LIST,
      calendar: [airing('f1', 6), { ...airing('f2', 1), hasFile: true }],
    })
    await screen.findByRole('button', { name: /^Amber Station\. .*\. 3 missing$/ })
    tab('Calendar')
    await screen.findByRole('button', { name: /^x\. S03E06\. Coming$/ })
    expect(screen.getByRole('button', { name: /^x\. S03E01\. Arrived$/ })).toBeTruthy()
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

describe('the calendar', () => {
  const SHOWN = { ...FOLLOWED, id: 'f1', posterPath: '/img/cover-of-f1.jpg' }
  const NEXT = {
    kind: 'series',
    followId: 'f1',
    seriesTitle: 'Cinder Bay',
    season: 3,
    episode: 6,
    title: 'The lamp',
    airDate: '2099-01-01',
    hasFile: false,
  }
  beforeEach(() => void imageSources.splice(0))
  const covers = (): readonly string[] =>
    imageSources.map((source) => JSON.stringify(source)).filter((s) => s.includes('cover-of-f1'))

  it('has the cover of each title, and a tap opens its page', async () => {
    open({ listFollowed: [SHOWN], calendar: [NEXT] })
    await screen.findByTestId('media-followed-series:7')
    imageSources.splice(0)
    tab('Calendar')
    fireEvent.click(await screen.findByTestId('media-calendar-row-f1'))
    expect(covers().length).toBeGreaterThan(0)
    expect(fakeHost.navCalls).toEqual([
      { method: 'push', args: ['Followed', { kind: 'series', tmdbId: 7 }] },
    ])
  })

  it('without the covers every day is still there, a line says so and reads them again', async () => {
    let up = false
    open({
      listFollowed: () => {
        if (!up) throw new Error('no answer')
        return [SHOWN]
      },
      calendar: [NEXT],
    })
    tab('Calendar')
    await screen.findByText('The covers could not be read.')
    const row = screen.getByTestId('media-calendar-row-f1')
    expect(within(row).getByText('S03E06 · The lamp')).toBeTruthy()
    // which title to open is not known: nothing to press
    expect(screen.queryByRole('button', { name: /^Cinder Bay/ })).toBeNull()
    up = true
    fireEvent.click(screen.getByTestId('media-catalogue-covers-unread-retry'))
    await screen.findByRole('button', { name: /^Cinder Bay/ })
    expect(screen.queryByText('The covers could not be read.')).toBeNull()
  })

  it('while the covers are on their way nothing is said to have failed', async () => {
    open({ listFollowed: held().answer, calendar: [NEXT] })
    tab('Calendar')
    await screen.findByTestId('media-calendar-row-f1')
    expect(screen.queryByText('The covers could not be read.')).toBeNull()
  })
})

describe('the search', () => {
  const name = (tmdbId: number, title: string) => ({ ...FOLLOWED, id: `f${tmdbId}`, tmdbId, title })
  const LIST = [name(7, 'Cinder Bay'), name(8, 'Cold Harbour'), name(9, 'Dry River')]
  const hit = (tmdbId: number, title: string) => ({ ...HIT, tmdbId, title })
  const release = (tmdbId: number, seriesTitle: string, airDate: string) => ({
    kind: 'series',
    followId: `f${tmdbId}`,
    seriesTitle,
    season: 1,
    episode: 2,
    title: null,
    airDate,
    hasFile: false,
  })
  const AHEAD = [
    release(9, 'Dry River', '2099-01-01'),
    release(7, 'Cinder Bay', '2099-01-02'),
    release(9, 'Dry River', '2099-01-03'),
  ]
  const above = () => within(screen.getByTestId('media-catalogue-among-followed'))
  const rows = (pattern: RegExp) => screen.queryAllByTestId(pattern).map((e) => e.dataset['testid'])
  const searchCalendar = (value: string): void => {
    fireEvent.change(screen.getByTestId('media-calendar-search'), { target: { value } })
  }

  it('finds among the followed titles at once, and online only once the text is still', async () => {
    const asked: string[] = []
    open({
      listFollowed: LIST,
      searchSeries: () => {
        asked.push('series')
        return [hit(70, 'Cinder Road')]
      },
    })
    await screen.findByTestId('media-followed-series:7')
    search('cinder')
    expect(above().getByText('1 title')).toBeTruthy()
    expect(rows(/^media-followed-/)).toEqual(['media-followed-series:7'])
    expect(asked).toEqual([])
    // what is on its way online has its place, and nothing is said not to exist
    expect(screen.getByText('To follow')).toBeTruthy()
    expect(screen.getByTestId('media-catalogue-loading')).toBeTruthy()
    await screen.findByTestId('media-hit-series:70', undefined, LATER)
    expect(screen.getByText('To follow · series')).toBeTruthy()
    fireEvent.click(screen.getByTestId('media-followed-series:7'))
    expect(fakeHost.navCalls).toEqual([
      { method: 'push', args: ['Followed', { kind: 'series', tmdbId: 7 }] },
    ])
  })

  it('a title found in both is shown once; one followed from here stays, marked', async () => {
    let list = LIST
    open({
      listFollowed: () => list,
      searchSeries: [{ ...hit(7, 'Cinder Bay'), followed: true }, hit(70, 'Cinder Road')],
      follow: () => {
        list = [...LIST, name(70, 'Cinder Road')]
        return name(70, 'Cinder Road')
      },
    })
    await screen.findByTestId('media-followed-series:7')
    search('cinder')
    await screen.findByTestId('media-hit-series:70', undefined, LATER)
    expect(rows(/^media-hit-/)).toEqual(['media-hit-series:70'])
    fireEvent.click(screen.getByTestId('media-follow-series:70'))
    await within(screen.getByTestId('media-hit-series:70')).findByText('Following')
  })

  it('says where it found nothing: among the followed ones, and online', async () => {
    open({ listFollowed: LIST })
    await screen.findByTestId('media-followed-series:7')
    search('zzyq')
    expect(above().getByText('Nothing you follow looks like “zzyq”.')).toBeTruthy()
    await screen.findByText('Nothing found for “zzyq”', undefined, LATER)
    expect(screen.getByText('To follow')).toBeTruthy()
  })

  it('with a viewer that has it, the search forgives mistakes and puts the best first', async () => {
    const asked: string[] = []
    setKitFuzzySearch((items, query) => {
      asked.push(query)
      return [...items].reverse().slice(0, 2)
    })
    open({ listFollowed: LIST })
    await screen.findByTestId('media-followed-series:7')
    search('rievr')
    expect(rows(/^media-followed-/)).toEqual(['media-followed-series:9', 'media-followed-series:8'])
    expect(asked).toContain('rievr')
  })

  it('the calendar has its own: the releases of the titles it matches, in order of date', async () => {
    // the best match first is not the order of a calendar
    setKitFuzzySearch((items) => [...items].reverse())
    open({ listFollowed: LIST, calendar: AHEAD })
    tab('Calendar')
    await screen.findAllByTestId('media-calendar-row-f9')
    searchCalendar('x')
    expect(rows(/^media-calendar-2099/)).toEqual([
      'media-calendar-2099-01-01',
      'media-calendar-2099-01-02',
      'media-calendar-2099-01-03',
    ])
    setKitFuzzySearch(undefined)
    searchCalendar('river')
    expect(rows(/^media-calendar-row-/)).toEqual(['media-calendar-row-f9', 'media-calendar-row-f9'])
    expect(screen.getByText('2 releases of 3')).toBeTruthy()
  })

  it('no release found is not an empty calendar, and one press shows them all again', async () => {
    open({ listFollowed: LIST, calendar: AHEAD })
    tab('Calendar')
    await screen.findAllByTestId('media-calendar-row-f9')
    searchCalendar('zzyq')
    expect(screen.getByText('No release looks like “zzyq”')).toBeTruthy()
    expect(screen.queryByText(/Nothing announced/)).toBeNull()
    fireEvent.click(screen.getByText('Clear the search'))
    expect(rows(/^media-calendar-row-/)).toHaveLength(3)
  })

  it('an empty calendar is said to be empty also with a text, and an unread one has no field', async () => {
    open({ listFollowed: LIST, calendar: [] })
    tab('Calendar')
    await screen.findByText(/Nothing announced/)
    searchCalendar('river')
    expect(screen.getByText(/Nothing announced/)).toBeTruthy()
    cleanup()
    open({ listFollowed: LIST, calendar: refuse() })
    tab('Calendar')
    await screen.findByText('Could not load the calendar')
    expect(screen.queryByTestId('media-calendar-search')).toBeNull()
  })
})
