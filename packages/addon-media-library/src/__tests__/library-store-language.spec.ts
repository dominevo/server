import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

/**
 * Item text per reader, over the real SQLite store: the language asked for, else the server's
 * default language, else the text stored with the item. Three languages that all differ.
 */

const TRANSLATIONS = {
  it: { title: 'Il Titolo', overview: 'La trama.' },
  fr: { title: 'Le Titre', overview: "L'intrigue." },
}

function row(id: string, fields: Record<string, unknown>) {
  return {
    id,
    kind: 'movie',
    parentId: null,
    title: 'The Title',
    sortTitle: 'the title',
    titleFold: 'the title',
    year: 2020,
    seasonNumber: null,
    episodeNumber: null,
    overview: 'The plot.',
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
    ...fields,
  }
}

describe('library reads in the reader language', () => {
  let real: RealDb
  let store: LibraryStore

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, recordingLogger(), () => 'it')
    await store.init()
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        row('movie', { translations: TRANSLATIONS, filePath: '/library/movie.mkv' }),
        row('show', {
          kind: 'series',
          title: 'The Show',
          sortTitle: 'the show',
          titleFold: 'the show',
          translations: TRANSLATIONS,
        }),
        row('ep', {
          kind: 'episode',
          parentId: 'show',
          title: 'Pilot',
          sortTitle: 'pilot',
          titleFold: 'pilot',
          seasonNumber: 1,
          episodeNumber: 1,
          topLevel: false,
          translations: null,
        }),
        row('legacy', {
          title: 'Old Row',
          sortTitle: 'old row',
          titleFold: 'old row',
          translations: null,
        }),
      ],
    )
  })
  afterEach(() => real.close())

  it('getItem: the language asked, else the server default, else the stored text', async () => {
    expect(await store.getItem('ann', 'movie', 'fr')).toMatchObject({
      title: 'Le Titre',
      overview: "L'intrigue.",
    })
    expect(await store.getItem('ann', 'movie', 'de')).toMatchObject({
      title: 'Il Titolo',
      overview: 'La trama.',
    })
    expect(await store.getItem('ann', 'movie')).toMatchObject({ title: 'Il Titolo' })
  })

  it('with the server default in a language the item lacks, the stored text answers', async () => {
    const english = new LibraryStore(real.db, recordingLogger(), () => 'de')
    expect(await english.getItem('ann', 'movie', 'es')).toMatchObject({
      title: 'The Title',
      overview: 'The plot.',
    })
  })

  it('the lists carry the reader title, and each reader gets their own', async () => {
    const titleOf = (items: readonly { id: string; title: string }[], id: string) =>
      items.find((entry) => entry.id === id)?.title
    expect(
      titleOf((await store.listMovies('ann', undefined, undefined, 'fr')).items, 'movie'),
    ).toBe('Le Titre')
    expect(
      titleOf((await store.listMovies('bob', undefined, undefined, 'it')).items, 'movie'),
    ).toBe('Il Titolo')
    expect(titleOf((await store.listSeries('ann', undefined, undefined, 'fr')).items, 'show')).toBe(
      'Le Titre',
    )
    expect(titleOf(await store.listRecentlyAdded('ann', 10, 'fr'), 'movie')).toBe('Le Titre')
  })

  it('search finds an item by its translated title', async () => {
    const ids = async (query: string, language?: string) =>
      (await store.search('ann', query, undefined, language)).map((entry) => entry.id).toSorted()
    expect(await ids('titre', 'fr')).toEqual(['movie', 'show'])
    expect(await ids('titre', 'it')).toEqual([])
    expect(await ids('the title')).toEqual(['movie'])
  })

  it('an episode keeps its stored text whatever the reader asks', async () => {
    const [episode] = await store.listEpisodes('ann', 'show', 1, 'fr')
    expect(episode).toMatchObject({ title: 'Pilot' })
  })

  it('a row written before translations existed reads as its stored text', async () => {
    expect(await store.getItem('ann', 'legacy', 'fr')).toMatchObject({ title: 'Old Row' })
  })

  it('continue watching carries the reader title', async () => {
    await store.setProgress('ann', {
      itemId: 'movie',
      positionMs: 5_000,
      durationMs: 100_000,
      updatedAt: 1,
    })
    const [entry] = await store.listContinue('ann', 5, 'fr')
    expect(entry?.item.title).toBe('Le Titre')
  })
})
