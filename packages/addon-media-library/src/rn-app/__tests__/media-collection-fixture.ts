/** An invented collection as the hub answers it: one film of each state, for the screen specs. */
import type { MediaCollection, MediaCollectionPart } from '@dominevo/types'

const part = (tmdbId: number, more: Partial<MediaCollectionPart>): MediaCollectionPart => ({
  tmdbId,
  title: `Harbour ${tmdbId}`,
  year: 2010 + tmdbId,
  state: 'missing',
  releaseDate: '2021-03-14',
  cinemaDate: null,
  libraryItemId: null,
  posterPath: null,
  onlinePosterUrl: null,
  followId: null,
  ...more,
})

export const PARTS: readonly MediaCollectionPart[] = [
  part(1, { state: 'watched', libraryItemId: 'lib-1' }),
  part(2, { state: 'in-library', libraryItemId: 'lib-2' }),
  part(3, { state: 'missing' }),
  part(4, { state: 'upcoming', releaseDate: '2099-02-12', cinemaDate: '2098-12-03' }),
  part(5, { state: 'undated', year: null, releaseDate: null }),
]

export const collection = (more: Partial<MediaCollection> = {}): MediaCollection => ({
  collectionId: 90,
  name: 'Tales of the Harbour',
  onlinePosterUrl: null,
  followed: false,
  followedByIt: 0,
  parts: PARTS,
  counts: {
    total: 5,
    inLibrary: 2,
    missing: 1,
    upcoming: 1,
    undated: 1,
    notFollowed: 0,
    unread: 0,
  },
  checkedAt: Date.UTC(2020, 11, 24, 12),
  unanswered: false,
  gone: false,
  departed: [],
  ...more,
})

/** The same, followed: the three films that are not here are followed because of it. */
export const followedCollection = (more: Partial<MediaCollection> = {}): MediaCollection =>
  collection({
    followed: true,
    followedByIt: 3,
    parts: PARTS.map((one) =>
      one.libraryItemId === null ? { ...one, followId: `tmdb-movie:${one.tmdbId}` } : one,
    ),
    ...more,
  })

export const ADDED = { total: 3, missing: 1, upcoming: 1, undated: 1, unread: 0 }
