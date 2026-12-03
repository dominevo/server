import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { MATCHES_DECLARATION, MatchCache } from '../match-cache.js'
import { ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIES = 2_345

function movieRow(n: number): Record<string, unknown> {
  const title = `Movie ${n}`
  return {
    id: `folder:m:${String(n).padStart(5, '0')}`,
    kind: 'movie',
    parentId: null,
    title,
    sortTitle: title.toLowerCase(),
    titleFold: title.toLowerCase(),
    year: 2000,
    seasonNumber: null,
    episodeNumber: null,
    overview: null,
    tvdbId: null,
    tmdbId: n,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    sourceId: 'folder',
    filePath: `/movies/${n}.mkv`,
    topLevel: true,
    addedAt: 1,
    seenAt: 1,
  }
}

describe('LibraryStore.queryAllItems over the real SQLite store', () => {
  let real: RealDb
  let store: LibraryStore

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, recordingLogger())
    await store.init()
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      Array.from({ length: MOVIES }, (_, i) => movieRow(i + 1)),
    )
  })
  afterEach(() => real.close())

  it('reads past the store default row cap that an unbounded query stops at', async () => {
    // The store caps a query with no limit; the Plex import read only that many and matched no movie.
    expect((await store.queryItems({})).length).toBeLessThan(MOVIES)
    const all = await store.queryAllItems()
    expect(all).toHaveLength(MOVIES)
    expect(new Set(all.map((row) => row.id)).size).toBe(MOVIES)
  })
})

describe('MatchCache over the real SQLite store', () => {
  it('a reload keeps every stored answer, past the store default row cap', async () => {
    const real = await openRealDb()
    try {
      await real.db.declare(MATCHES_DECLARATION)
      const cache = await MatchCache.load(real.db, () => 1_000)
      for (let n = 0; n < MOVIES; n += 1) cache.putMatch(`tvmaze:k${n}`, { found: false })
      await cache.flush(real.db)
      // Before the paged read, answers past the cap were forgotten and asked of the provider again.
      const again = await MatchCache.load(real.db, () => 2_000)
      for (let n = 0; n < MOVIES; n += 1)
        expect(again.getMatch(`tvmaze:k${n}`)).toEqual({ found: false })
    } finally {
      real.close()
    }
  })
})
