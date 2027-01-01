import { describe, expect, it } from 'vitest'
import type { MediaCollection, MediaCollectionPart } from '@dominevo/types'
import { parseCollection } from '../media-collections.js'
import {
  filmRow,
  hasFilmQueue,
  queueFilms,
  queueOffset,
  QUEUE_ROW,
  withPlayingPlace,
} from '../media-player-queue.js'

const part = (tmdbId: number, over: Partial<MediaCollectionPart> = {}): MediaCollectionPart => ({
  tmdbId,
  title: `Example Film ${String(tmdbId)}`,
  year: 2000 + tmdbId,
  state: 'in-library',
  releaseDate: null,
  cinemaDate: null,
  libraryItemId: `film-${String(tmdbId)}`,
  posterPath: `/posters/${String(tmdbId)}.jpg`,
  onlinePosterUrl: null,
  followId: null,
  ...over,
})

function collectionOf(parts: readonly MediaCollectionPart[]): MediaCollection {
  const parsed = parseCollection({
    collectionId: 7,
    name: 'Example Collection',
    onlinePosterUrl: null,
    followed: false,
    checkedAt: 1,
    counts: {
      total: parts.length,
      inLibrary: parts.length,
      missing: 0,
      upcoming: 0,
      undated: 0,
      notFollowed: 0,
      unread: 0,
    },
    parts,
  })
  if (parsed === null) throw new Error('the fixture is not a collection')
  return parsed
}

describe('the queue of a film', () => {
  it('lists the films of its collection the library holds, in its order', () => {
    const collection = collectionOf([
      part(1, { state: 'watched' }),
      part(2, { state: 'missing', libraryItemId: null }),
      part(3),
    ])
    expect(queueFilms(collection).map((film) => film.itemId)).toEqual(['film-1', 'film-3'])
    expect(hasFilmQueue(collection)).toBe(true)
  })
  it('is none for a film alone, or the only one held of its collection', () => {
    expect(hasFilmQueue(null)).toBe(false)
    expect(
      hasFilmQueue(collectionOf([part(1), part(2, { state: 'missing', libraryItemId: null })])),
    ).toBe(false)
  })
  it('draws a film as a row that plays its library item, watched or not', () => {
    const [seen, fresh] = queueFilms(collectionOf([part(1, { state: 'watched' }), part(3)]))
    if (seen === undefined || fresh === undefined) throw new Error('two films expected')
    expect(filmRow(seen)).toMatchObject({ id: 'film-1', title: 'Example Film 1', playable: true })
    expect(filmRow(seen).progress?.watched).toBe(true)
    expect(filmRow(fresh).progress).toBeNull()
  })
})

describe('the row of what plays', () => {
  const row = filmRow({ itemId: 'film-3', part: part(3) })
  it('says where the player is now', () => {
    const now = withPlayingPlace(row, { positionMs: 321_000, durationMs: 1_440_000 })
    expect(now.progress).toMatchObject({ positionMs: 321_000, durationMs: 1_440_000 })
    expect(now.durationMs).toBe(1_440_000)
  })
  it('is left as the hub has it while the length is not known', () => {
    expect(withPlayingPlace(row, { positionMs: 5_000, durationMs: 0 })).toBe(row)
  })
})

describe('where the queue opens', () => {
  it('is on the row that plays, the one before it in sight', () => {
    expect(queueOffset(0, QUEUE_ROW.height)).toBe(0)
    expect(queueOffset(1, QUEUE_ROW.height)).toBe(0)
    expect(queueOffset(5, QUEUE_ROW.height)).toBe(4 * QUEUE_ROW.height)
  })
})
