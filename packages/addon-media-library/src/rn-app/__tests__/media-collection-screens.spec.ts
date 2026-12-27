// @vitest-environment jsdom
/** A collection of films on screen: on the page of a film, on its own page, and in the Catalogue. */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MediaCatalogueScreen } from '../MediaCatalogueScreen.js'
import { MediaCollectionScreen } from '../MediaCollectionScreen.js'
import { MediaMovieScreen } from '../MediaMovieScreen.js'
import { forgetSection } from '../media-frame.js'
import { fakeHost, type FakeHost, type HubAnswer } from './host-stubs/fake-host.js'
import { ADDED, collection, followedCollection, PARTS } from './media-collection-fixture.js'
import { mountScreen } from './mount.js'

beforeEach(() => forgetSection())
afterEach(cleanup)

const LATER = { timeout: 3000 }
const admin = (host: FakeHost): void => {
  host.isAdmin = true
}
const refuse =
  (message = 'no answer'): HubAnswer =>
  () => {
    throw new Error(message)
  }
const mount = (
  element: Parameters<typeof mountScreen>[0],
  hub: Record<string, HubAnswer>,
  tweak = admin,
) =>
  mountScreen(
    element,
    Object.fromEntries(Object.entries(hub).map(([m, answer]) => [`mediaLibrary.${m}`, answer])),
    tweak,
  )
const sent = (method: string) =>
  fakeHost.mutations.filter((m) => m.method === method).map(({ input }) => input)
/** The hub after a write: the reads answer what the write left. */
const becomes = (read: string, value: unknown, answer: unknown) => (): unknown => {
  fakeHost.hub[`mediaLibrary.${read}`] = value
  return answer
}

const MOVIE = {
  id: 'lib-2',
  kind: 'movie',
  title: 'Harbour 2',
  year: 2012,
  addedAt: 1,
  durationMs: 10_200_000,
  playable: true,
  progress: null,
  overview: 'A map of a port.',
}

describe('on the page of a film', () => {
  const openMovie = (answer: HubAnswer, hub: Record<string, HubAnswer> = {}, tweak = admin) =>
    mount(
      createElement(MediaMovieScreen, { movieId: 'lib-2' }),
      { getItem: MOVIE, getProgress: null, getMovieCollection: answer, ...hub },
      tweak,
    )
  const read = (value = collection()) => ({ kind: 'read', collection: value })

  it('the others of its collection stand in a row, each with where it is', async () => {
    openMovie(read())
    const row = within(await screen.findByTestId('media-movie-collection'))
    expect(row.getByText('Collection: Tales of the Harbour')).toBeTruthy()
    expect(row.getByText('2 of 5 in the library, 1 coming')).toBeTruthy()
    expect(
      row
        .getAllByRole('button')
        .map((one) => one.getAttribute('aria-label'))
        .filter((label) => label?.startsWith('Harbour')),
    ).toEqual([
      'Harbour 1. 2011. Watched',
      'Harbour 2. 2012 · this movie. In the library',
      'Harbour 3. 2013. Missing',
      'Harbour 4. at home from Feb 12, 2099. Coming',
      'Harbour 5. announced. No date',
    ])
    // the check of a watched film is on its picture too
    expect(row.getAllByLabelText('Watched')).toHaveLength(1)
  })

  it('one that is here opens its page, one that is not opens the collection, and so does "See all"', async () => {
    openMovie(read())
    const row = within(await screen.findByTestId('media-movie-collection'))
    fireEvent.click(row.getByLabelText(/^Harbour 2\./))
    expect(fakeHost.navCalls).toEqual([])
    fireEvent.click(row.getByLabelText(/^Harbour 1\./))
    fireEvent.click(row.getByLabelText(/^Harbour 3\./))
    fireEvent.click(row.getByLabelText('See all: Collection: Tales of the Harbour'))
    const page = { method: 'push', args: ['Collection', { collectionId: 90 }] }
    expect(fakeHost.navCalls).toEqual([
      { method: 'push', args: ['Movie', { id: 'lib-1' }] },
      page,
      page,
    ])
  })

  it.each([
    ['of no collection', { kind: 'none' }],
    ['whose collection is not known', { kind: 'unknown' }],
    ['on a hub that does not answer', refuse()],
    [
      'whose others may not be seen',
      read(collection({ parts: PARTS.slice(1, 2), counts: { ...collection().counts, total: 1 } })),
    ],
  ])('nothing is said on a film %s', async (_, answer) => {
    openMovie(answer)
    await screen.findByText('Play')
    await act(() => new Promise((done) => setTimeout(done, 20)))
    expect(screen.queryByTestId('media-movie-collection')).toBeNull()
    expect(screen.queryByTestId('media-movie-collection-unread')).toBeNull()
  })

  it('followed in one tap with no question; what it added is said and can be taken back', async () => {
    openMovie(read(), {
      followCollection: becomes('getMovieCollection', read(followedCollection()), {
        collection: followedCollection(),
        added: ADDED,
      }),
      unfollowCollection: becomes('getMovieCollection', read(), { removed: true }),
    })
    await screen.findByText(
      'Follows the 3 movies you do not have at once. By itself it downloads nothing.',
    )
    fireEvent.click(screen.getByTestId('media-collection-follow'))
    await screen.findByText('Collection followed')
    expect(fakeHost.confirms).toEqual([])
    expect(sent('followCollection')).toEqual([{ collectionId: 90 }])
    expect(
      screen.getByText('Added 3 movies you do not have: 1 missing, 1 coming, 1 without a date.'),
    ).toBeTruthy()
    fireEvent.click(screen.getByText('Undo'))
    await screen.findByText('Follow the collection')
    expect(sent('unfollowCollection')).toEqual([{ collectionId: 90 }])
    expect(screen.queryByTestId('media-collection-added')).toBeNull()
  })

  it('a follow the hub did not confirm is said, and the button stays', async () => {
    openMovie(read(), { followCollection: refuse() })
    fireEvent.click(await screen.findByTestId('media-collection-follow'))
    await waitFor(() => expect(fakeHost.notices).toHaveLength(1))
    expect(fakeHost.notices[0]?.title).toContain('Tales of the Harbour')
    expect(screen.getByText('Follow the collection')).toBeTruthy()
  })

  it('who is not an administrator sees the films and nothing to follow', async () => {
    openMovie(read(), {}, () => undefined)
    await screen.findByTestId('media-movie-collection')
    expect(screen.queryByTestId('media-collection-follow')).toBeNull()
    expect(screen.queryByText(/Follows the/)).toBeNull()
  })

  it('others that could not be read are said so: no number, nothing to follow, and a way to ask again', async () => {
    openMovie({ kind: 'unread', collectionId: 90, name: 'Tales of the Harbour' })
    const block = within(await screen.findByTestId('media-movie-collection-unread'))
    expect(block.getByText('Could not read the other movies of this collection.')).toBeTruthy()
    expect(screen.queryByText(/in the library/)).toBeNull()
    expect(screen.queryByTestId('media-collection-follow')).toBeNull()
    fakeHost.hub['mediaLibrary.getMovieCollection'] = read()
    fireEvent.click(block.getByText('Retry'))
    await screen.findByTestId('media-movie-collection')
  })
})

describe('its own page', () => {
  const openPage = (hub: Record<string, HubAnswer>, tweak = admin) =>
    mount(createElement(MediaCollectionScreen, { collectionId: 90 }), hub, tweak)
  const row = (tmdbId: number) => within(screen.getByTestId(`media-part-${tmdbId}`))

  it('says how many are here, missing and coming, and what the numbers leave out', async () => {
    openPage({ getCollection: followedCollection() })
    const counts = within(await screen.findByTestId('media-followed-counts'))
    expect(counts.getByLabelText('In the library: 2')).toBeTruthy()
    expect(counts.getByLabelText('Missing: 1')).toBeTruthy()
    expect(counts.getByLabelText('Coming: 1')).toBeTruthy()
    expect(screen.getByText('Collection · 5 movies · since 2011')).toBeTruthy()
    expect(screen.getByText('One has no date yet. New movies add themselves.')).toBeTruthy()
    expect(fakeHost.header).toMatchObject({ title: 'Tales of the Harbour' })
    // no promise of a file, and remakes are not in it
    expect(
      screen.getByText(/remakes and side stories are left out.*downloads nothing/),
    ).toBeTruthy()
  })

  it('one film is stopped and followed again by itself, each in one tap', async () => {
    const stopped = followedCollection({
      parts: followedCollection().parts.map((part) =>
        part.tmdbId === 3 ? { ...part, state: 'not-followed', followId: null } : part,
      ),
      counts: { ...collection().counts, missing: 0, notFollowed: 1 },
    })
    openPage({
      getCollection: followedCollection(),
      unfollow: becomes('getCollection', stopped, { removed: true }),
      follow: becomes('getCollection', followedCollection(), {
        kind: 'movie',
        id: 'tmdb-movie:3',
        tmdbId: 3,
        title: 'Harbour 3',
      }),
    })
    fireEvent.click(await screen.findByLabelText('Stop following “Harbour 3”'))
    await waitFor(() => expect(row(3).getByText('Not followed')).toBeTruthy())
    expect(sent('unfollow')).toEqual([{ id: 'tmdb-movie:3' }])
    expect(screen.getByText(/^One has no date yet, one you do not follow\./)).toBeTruthy()
    expect(screen.getByLabelText('Missing: 0')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Follow “Harbour 3”'))
    await waitFor(() => expect(row(3).getByText('Missing')).toBeTruthy())
    expect(sent('follow')).toEqual([{ kind: 'movie', tmdbId: 3 }])
  })

  it('a film that is here opens its page and has nothing to stop or to follow', async () => {
    const parts = followedCollection().parts.map((one) =>
      one.tmdbId === 2 ? { ...one, followId: 'tmdb-movie:2' } : one,
    )
    openPage({ getCollection: followedCollection({ parts }) })
    fireEvent.click(await screen.findByTestId('media-part-1'))
    expect(fakeHost.navCalls).toEqual([{ method: 'push', args: ['Movie', { id: 'lib-1' }] }])
    expect(screen.queryByTestId('media-part-follow-1')).toBeNull()
    expect(screen.queryByTestId('media-part-stop-2')).toBeNull()
    expect(screen.getByTestId('media-part-stop-3')).toBeTruthy()
  })

  it('all of it is stopped after a question that says how many go', async () => {
    openPage({
      getCollection: followedCollection(),
      unfollowCollection: becomes('getCollection', collection(), { removed: true }),
    })
    const stop = await screen.findByTestId('media-collection-stop')
    fakeHost.confirmAnswer = false
    fireEvent.click(stop)
    await waitFor(() => expect(fakeHost.confirms).toHaveLength(1))
    expect(fakeHost.confirms).toEqual([{ title: 'Stop following “Tales of the Harbour”?' }])
    expect(fakeHost.confirmMessage).toContain('the 3 movies added with the collection')
    expect(sent('unfollowCollection')).toEqual([])
    fakeHost.confirmAnswer = true
    fireEvent.click(stop)
    await screen.findByTestId('media-collection-follow')
    expect(sent('unfollowCollection')).toEqual([{ collectionId: 90 }])
    expect(screen.queryByText(/add themselves/)).toBeNull()
    expect(screen.queryByTestId('media-part-follow-3')).toBeNull()
  })

  it('when the source does not answer, says of which day the list is and that all is still followed', async () => {
    openPage({
      getCollection: followedCollection({ unanswered: true }),
      refreshCollection: becomes('getCollection', followedCollection(), followedCollection()),
    })
    const notice = within(await screen.findByTestId('media-collection-unanswered'))
    expect(
      notice.getByText(
        'TMDB does not answer: this is the list of December 24. You still follow everything.',
      ),
    ).toBeTruthy()
    expect(screen.getByLabelText('Missing: 1')).toBeTruthy()
    fireEvent.click(notice.getByText('Retry'))
    await waitFor(() => expect(screen.queryByTestId('media-collection-unanswered')).toBeNull())
    expect(sent('refreshCollection')).toEqual([{ collectionId: 90 }])
  })

  it('the bar checks a followed one online, and only reads again one nobody follows', async () => {
    openPage({ getCollection: collection(), refreshCollection: refuse() })
    await screen.findByTestId('media-collection-follow')
    act(() => fakeHost.header?.actions?.[0]?.onPress())
    await act(() => new Promise((done) => setTimeout(done, 20)))
    expect(sent('refreshCollection')).toEqual([])
  })

  it('one the source dropped, and a film that left it, are said; both stay followed', async () => {
    openPage({
      getCollection: followedCollection({
        gone: true,
        departed: [{ tmdbId: 9, title: 'Harbour 9' }],
      }),
    })
    expect((await screen.findByTestId('media-collection-gone')).textContent).toContain(
      'You still follow its movies, one by one.',
    )
    expect(screen.getByTestId('media-collection-departed-9').textContent).toBe(
      '“Harbour 9” is not in the collection any more. You still follow it.',
    )
    expect(screen.queryByText(/add themselves/)).toBeNull()
  })

  it('one that is not there is told from one that could not be read', async () => {
    openPage({ getCollection: refuse('collection-not-found: there is no collection 90') })
    await screen.findByText('There is no such collection')
    cleanup()
    openPage({ getCollection: refuse() })
    await screen.findByText('Could not load the collection')
  })
})

describe('in the Catalogue', () => {
  const movie = (tmdbId: number, title: string) => ({
    kind: 'movie',
    id: `tmdb-movie:${tmdbId}`,
    title,
    tmdbId,
    year: 2020,
    createdAt: 1,
    libraryItemId: null,
    posterPath: null,
    catalogRefreshedAt: 5,
    releaseDate: '2020-11-12',
    hasFile: false,
  })
  const FOUND = {
    collectionId: 91,
    name: 'Old Harbour',
    onlinePosterUrl: null,
    counts: { total: 4, inLibrary: 1 },
    followed: false,
  }
  const openCatalogue = (hub: Record<string, HubAnswer> = {}) =>
    mount(createElement(MediaCatalogueScreen), {
      listFollowed: [movie(3, 'Harbour 3'), movie(70, 'Quiet Pier')],
      listCollections: [followedCollection()],
      calendar: [],
      searchSeries: [],
      lookupMovies: [],
      searchCollections: [],
      ...hub,
    })
  const search = (value: string): void => {
    fireEvent.change(screen.getByTestId('media-catalogue-search'), { target: { value } })
  }

  it('one row stands for the collection and its films, and both are counted', async () => {
    openCatalogue()
    const row = await screen.findByTestId('media-followed-collection-90')
    expect(row.textContent).toContain('Collection · 2 of 5 in the library, 1 coming')
    expect(row.textContent).toContain('1 missing')
    expect(screen.queryByTestId('media-followed-movie:3')).toBeNull()
    expect(screen.getByText('1 title and 1 collection')).toBeTruthy()
    fireEvent.click(row)
    expect(fakeHost.navCalls).toEqual([
      { method: 'push', args: ['Collection', { collectionId: 90 }] },
    ])
  })

  it('"with missing" counts and keeps a collection that lacks a film', async () => {
    openCatalogue({ listFollowed: [{ ...movie(70, 'Quiet Pier'), hasFile: true }] })
    fireEvent.click(await screen.findByText('With missing 1'))
    expect(screen.getByTestId('media-followed-collection-90')).toBeTruthy()
    expect(screen.queryByTestId('media-followed-movie:70')).toBeNull()
    expect(screen.getByText('1 of 2')).toBeTruthy()
  })

  it('collections that could not be read are said, their films listed one by one', async () => {
    openCatalogue({ listCollections: refuse() })
    await screen.findByTestId('media-followed-movie:3')
    expect(screen.getByTestId('media-catalogue-collections-unread')).toBeTruthy()
    expect(screen.getByText('2 titles')).toBeTruthy()
    fakeHost.hub['mediaLibrary.listCollections'] = [followedCollection()]
    fireEvent.click(screen.getByTestId('media-catalogue-collections-unread-retry'))
    await screen.findByTestId('media-followed-collection-90')
    expect(screen.queryByTestId('media-followed-movie:3')).toBeNull()
  })

  it('a search finds a followed collection by one of its films, and does not offer it again', async () => {
    openCatalogue({
      searchCollections: [{ ...FOUND, collectionId: 90, followed: true }, FOUND],
    })
    await screen.findByTestId('media-followed-collection-90')
    search('Harbour 4')
    const above = within(screen.getByTestId('media-catalogue-among-followed'))
    expect(above.getByTestId('media-followed-collection-90')).toBeTruthy()
    expect(above.getByText('1 collection')).toBeTruthy()
    await screen.findByTestId('media-hit-collection-91', undefined, LATER)
    expect(screen.queryByTestId('media-hit-collection-90')).toBeNull()
  })

  it('one found is followed where it stands, says what it added, and is taken back', async () => {
    const mine = followedCollection({ collectionId: 91, name: 'Old Harbour' })
    openCatalogue({
      searchCollections: [FOUND],
      followCollection: { collection: mine, added: ADDED },
      unfollowCollection: { removed: true },
    })
    await screen.findByTestId('media-followed-collection-90')
    search('Old')
    const hit = await screen.findByTestId('media-hit-collection-91', undefined, LATER)
    expect(hit.textContent).toContain('Collection · 4 movies · 1 in the library')
    fireEvent.click(within(hit).getByText('Follow'))
    await waitFor(() =>
      expect(hit.textContent).toContain('Collection · 4 movies · followed: 3 movies added'),
    )
    fireEvent.click(within(hit).getByText('Undo'))
    await waitFor(() => expect(hit.textContent).toContain('1 in the library'))
    expect(within(hit).getByText('Follow')).toBeTruthy()
    expect(sent('unfollowCollection')).toEqual([{ collectionId: 91 }])
  })
})
