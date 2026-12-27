/** What a collection of films says, from the hub's answer to words. */
import { describe, expect, it } from 'vitest'
import type { FollowedMovie, MediaCollectionCounts } from '@dominevo/types'
import type { Phrase } from '../media-catalogue.js'
import {
  addedPhrases,
  besidesPhrases,
  catalogueEntries,
  collectionFacts,
  collectionPill,
  countsPhrases,
  entryLacks,
  entryWords,
  parseCollection,
  parseCollectionHit,
  parseMovieCollection,
  partLine,
  partNote,
  toAdd,
} from '../media-collections.js'
import { parseMediaPath, collectionPath, linkedSection } from '../media-routes.js'
import { translatorFor } from '../i18n/index.js'
import { collection, followedCollection, PARTS } from './media-collection-fixture.js'

const clock = { now: new Date(2030, 0, 10, 12).getTime(), language: 'en' }
const t = translatorFor('en')
const say = (phrases: readonly Phrase[]): string =>
  phrases.map(({ key, values }) => t(key, values)).join(' | ')
const counts = (more: Partial<MediaCollectionCounts>): MediaCollectionCounts => ({
  ...collection().counts,
  ...more,
})

describe('what the hub answers', () => {
  it('is read as it is', () => {
    expect(parseCollection(collection())).toEqual(collection())
    expect(parseMovieCollection({ kind: 'read', collection: collection() })).toEqual({
      kind: 'read',
      collection: collection(),
    })
    expect(parseMovieCollection({ kind: 'none' })).toEqual({ kind: 'none' })
  })

  it('one with a movie or a number that cannot be read is no answer, never fewer movies or a zero', () => {
    expect(parseCollection({ ...collection(), parts: [...PARTS, { tmdbId: 6 }] })).toBeNull()
    expect(parseCollection({ ...collection(), counts: { total: 5 } })).toBeNull()
    expect(parseMovieCollection({ kind: 'read', collection: {} })).toBeNull()
  })

  it('a hit without its counts says so', () => {
    expect(parseCollectionHit({ collectionId: 4, name: 'Pier', counts: null })).toMatchObject({
      counts: null,
      followed: false,
    })
  })
})

describe('a movie of it', () => {
  it('on the page says its days until it is here, then its year', () => {
    expect(PARTS.map((part) => say(partLine(part, clock)))).toEqual([
      '2011',
      '2012',
      'at home from Mar 14, 2021',
      'in cinemas from Dec 3, 2098 | at home from Feb 12, 2099',
      'announced, no date yet',
    ])
  })

  it('under a poster says one thing, and which one is this movie', () => {
    expect(PARTS.map((part) => say(partNote(part, 'lib-2', clock)))).toEqual([
      '2011',
      '2012 | this movie',
      '2013',
      'at home from Feb 12, 2099',
      'announced',
    ])
  })

  it('in cinemas only says the cinema', () => {
    const [, , , upcoming] = PARTS
    if (upcoming === undefined) throw new Error('fixture')
    const inCinemas = { ...upcoming, releaseDate: null }
    expect(say(partNote(inCinemas, 'x', clock))).toBe('in cinemas from Dec 3, 2098')
    expect(say(partLine(inCinemas, clock))).toBe('in cinemas from Dec 3, 2098')
  })
})

describe('the whole of it', () => {
  it('counts what is here and what is coming, and nothing that is zero', () => {
    expect(say(countsPhrases(counts({})))).toBe('2 of 5 in the library | 1 coming')
    expect(say(countsPhrases(counts({ upcoming: 0 })))).toBe('2 of 5 in the library')
    expect(say(collectionFacts(collection()))).toBe('Collection | 5 movies | since 2011')
    expect(say(besidesPhrases(counts({ notFollowed: 1 })))).toBe(
      'one has no date yet | one you do not follow',
    )
    expect(say(addedPhrases({ total: 3, missing: 2, upcoming: 1, undated: 0, unread: 0 }))).toBe(
      '2 missing | 1 coming',
    )
  })

  it.each([
    [{}, 'media.catalogue.missingCount'],
    [{ missing: 0 }, 'media.catalogue.upToDate'],
    [{ missing: 0, unread: 1 }, 'media.catalogue.notRead'],
    [{ missing: 0, inLibrary: 5 }, 'media.catalogue.complete'],
    [{ missing: 0, inLibrary: 0 }, 'media.catalogue.notOut'],
  ])('%j is %s', (more, key) => {
    expect(collectionPill(collection({ counts: counts(more) })).key).toBe(key)
  })

  it('would add the movies with neither a file nor a follow', () => {
    expect(toAdd(collection())).toBe(3)
    expect(toAdd(followedCollection())).toBe(0)
  })
})

describe('the list of the followed', () => {
  const movie = (tmdbId: number, title: string): FollowedMovie => ({
    kind: 'movie',
    id: `tmdb-movie:${tmdbId}`,
    tmdbId,
    title,
    year: 2020,
    createdAt: 1,
    libraryItemId: null,
    posterPath: null,
    catalogRefreshedAt: 5,
    releaseDate: '2020-01-01',
    hasFile: false,
  })
  const entries = catalogueEntries(
    [movie(3, 'Harbour 3'), movie(70, 'Quiet Pier'), movie(71, 'Zenith')],
    [followedCollection()],
  )

  it('has a collection in place of its movies, in the order of the names', () => {
    expect(entries.map(({ name }) => name)).toEqual([
      'Quiet Pier',
      'Tales of the Harbour',
      'Zenith',
    ])
  })

  it('a collection lacks something when a movie of it is missing, and is found by a movie of it', () => {
    const [, one] = entries
    if (one?.kind !== 'collection') throw new Error('no collection')
    expect(entryLacks(one, clock.now)).toBe(true)
    const whole = { ...one, collection: collection({ counts: counts({ missing: 0 }) }) }
    expect(entryLacks(whole, clock.now)).toBe(false)
    expect(entryWords(one)).toContain('Harbour 4')
  })
})

it('has a page of its own, of the Catalogue', () => {
  expect(parseMediaPath(collectionPath(90))).toEqual({
    name: 'Collection',
    params: { collectionId: 90 },
  })
  expect(linkedSection(collectionPath(90))).toBe('catalogue')
})
