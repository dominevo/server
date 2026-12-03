import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

/** A–Z order is the order of the title the reader SEES, decided before the page is cut. */

function movie(id: string, title: string, translations: Record<string, unknown> | null) {
  return {
    id,
    kind: 'movie',
    parentId: null,
    title,
    sortTitle: title.toLowerCase(),
    titleFold: title.toLowerCase(),
    year: 2020,
    seasonNumber: null,
    episodeNumber: null,
    overview: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    sourceId: 'folder',
    filePath: null,
    topLevel: true,
    addedAt: 1,
    seenAt: 1,
    translations,
  }
}

describe('lists are sorted by the shown title', () => {
  let real: RealDb
  let store: LibraryStore

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, recordingLogger(), () => 'en')
    await store.init()
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        movie('a', 'Alpha', { it: { title: 'Zeta', overview: null } }),
        movie('b', 'Bravo', null),
        movie('c', 'Charlie', null),
        movie('e', 'Élan', { it: { title: 'Elan Vital', overview: null } }),
      ],
    )
  })
  afterEach(() => real.close())

  it('a translated title moves the item', async () => {
    const stored = await store.listMovies('ann')
    expect(stored.items.map((m) => m.id)).toEqual(['a', 'b', 'c', 'e'])
    const italian = await store.listMovies('ann', undefined, undefined, 'it')
    expect(italian.items.map((m) => m.title)).toEqual(['Bravo', 'Charlie', 'Elan Vital', 'Zeta'])
  })

  it('the page is cut after the order: offset and limit follow the shown titles', async () => {
    const page = await store.listMovies('ann', 1, 3, 'it')
    expect(page.items.map((m) => m.title)).toEqual(['Zeta'])
    expect(page.total).toBe(4)
  })

  it('search orders its hits by the shown title', async () => {
    const hits = await store.search('ann', 'a', undefined, 'it')
    const titles = hits.map((m) => m.title)
    expect(titles).toEqual(titles.toSorted((x, y) => x.localeCompare(y, 'it')))
    expect(titles.at(-1)).toBe('Zeta')
  })
})
