import { beforeEach, describe, expect, it } from 'vitest'
import { enrichItems } from '../enrich.js'
import { EMPTY_DETAILS } from '../item-details.js'
import { MatchCache } from '../match-cache.js'
import type { MetadataProvider, ProviderMatch } from '../metadata.js'
import { newItem, type NewItem } from '../new-item.js'
import { recordingLogger } from './helpers.js'

/** What the provider said when it was last asked, as a match of today's shape. */
function matchOf(n: number, over: Partial<ProviderMatch> = {}): ProviderMatch {
  return {
    providerId: 'tmdb',
    remoteId: String(n),
    title: `Known ${n}`,
    year: 2001,
    overview: `Plot ${n}.`,
    tvdbId: null,
    tmdbId: n,
    imdbId: null,
    poster: `https://x.test/${n}.jpg`,
    fanart: null,
    translations: {},
    seasonPosters: {},
    details: { ...EMPTY_DETAILS, trailer: null },
    ...over,
  }
}

function folderItem(kind: 'movie' | 'series', n: number): NewItem {
  return newItem({
    id: `folder:${kind}:${n}`,
    kind,
    title: `File ${n}`,
    sourceId: 'folder',
    topLevel: true,
  })
}

const KEPT = (n: number) => ({
  title: `Known ${n}`,
  overview: `Plot ${n}.`,
  posterSource: `https://x.test/${n}.jpg`,
  tmdbId: n,
})

describe('a cached match outlives a provider that does not answer', () => {
  let asked: string[] = []
  let answers = false
  let cache: MatchCache

  const provider: MetadataProvider = {
    id: 'tmdb',
    kinds: ['movie', 'series'],
    translates: true,
    providesDetails: true,
    providesTrailers: true,
    providesSeasonPosters: true,
    async identify(_kind, title) {
      asked.push(title)
      if (!answers) throw new Error('HTTP 503')
      const n = Number(title.split(' ')[1])
      return matchOf(n, { details: { ...EMPTY_DETAILS, trailer: 'abcdefghijk' } })
    },
    async episodes() {
      return []
    },
  }
  const run = (items: readonly NewItem[]) =>
    enrichItems(items, ['tmdb'], {
      reader: { list: async () => new Map(), nfo: async () => null },
      providers: [provider],
      cache,
      logger: recordingLogger(),
    })
  const keep = (kind: 'movie' | 'series', n: number, match: ProviderMatch): void =>
    cache.putMatch(`tmdb:id2:${kind}:file ${n}:0`, { found: true, match })

  beforeEach(() => {
    asked = []
    answers = false
    cache = new MatchCache(() => 0)
  })

  it('a film matched before trailers were kept loses nothing when the ask answers 503, and is asked at the next scan', async () => {
    keep('movie', 1, matchOf(1, { details: EMPTY_DETAILS }))
    const [film] = await run([folderItem('movie', 1)])
    expect(asked).toEqual(['File 1'])
    expect(film).toMatchObject(KEPT(1))
    answers = true
    const [next] = await run([folderItem('movie', 1)])
    expect(asked).toEqual(['File 1', 'File 1'])
    expect(next?.details?.trailer).toBe('abcdefghijk')
  })

  it('the films after the provider was paused for the scan keep theirs too, old entries and current ones', async () => {
    for (const n of [1, 2, 3, 4]) keep('movie', n, matchOf(n, { details: EMPTY_DETAILS }))
    keep('movie', 5, matchOf(5))
    const films = await run([1, 2, 3, 4, 5].map((n) => folderItem('movie', n)))
    expect(asked).toHaveLength(3)
    films.forEach((film, at) => expect(film).toMatchObject(KEPT(at + 1)))
  })

  it.each([
    ['translations', 'movie', { translations: undefined }],
    ['details', 'movie', { details: undefined }],
    ['season posters', 'series', { seasonPosters: undefined }],
  ] as const)('a match cached before %s were kept is kept the same way', async (_what, kind, over) => {
    keep(kind, 1, matchOf(1, over))
    const [item] = await run([folderItem(kind, 1)])
    expect(asked).toEqual(['File 1'])
    expect(item).toMatchObject(KEPT(1))
  })
})
