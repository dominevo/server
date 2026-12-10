import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { MatchCache } from '../match-cache.js'
import type { LookupIds, MetadataProvider, ProviderMatch } from '../metadata.js'
import { newItem } from '../new-item.js'
import type { LocalReader } from '../sidecars.js'
import { recordingLogger } from './helpers.js'

const EMPTY_READER: LocalReader = {
  list: async () => new Map(),
  nfo: async () => null,
}

const match = (providerId: string, over: Partial<ProviderMatch>): ProviderMatch => ({
  providerId,
  remoteId: `${providerId}-1`,
  title: 'X',
  year: 2026,
  overview: null,
  tvdbId: null,
  tmdbId: null,
  imdbId: null,
  poster: null,
  fanart: null,
  ...over,
})

describe('a TMDB id found by ids a later provider gained', () => {
  const run = async (asked: LookupIds[]) => {
    const tmdb: MetadataProvider = {
      id: 'tmdb',
      kinds: ['series'],
      lookupBy: ['tmdbId', 'imdbId', 'tvdbId'],
      identify: async () => null,
      lookup: async (_kind, ids) => {
        asked.push(ids)
        return ids.imdbId === 'tt1' ? match('tmdb', { tmdbId: 603, imdbId: 'tt1' }) : null
      },
      episodes: async () => [],
    }
    const tvmaze: MetadataProvider = {
      id: 'tvmaze',
      kinds: ['series'],
      identify: async () => match('tvmaze', { imdbId: 'tt1' }),
      episodes: async () => [],
    }
    const [item] = await enrichItems(
      [
        newItem({
          id: 's',
          kind: 'series',
          title: 'X',
          sourceId: 'folder',
          topLevel: true,
        }),
      ],
      DEFAULT_STEPS,
      {
        reader: EMPTY_READER,
        providers: [tmdb, tvmaze],
        images: [],
        cache: new MatchCache(() => 0),
        logger: recordingLogger(),
      },
    )
    return item
  }

  it('ends with tmdbId set when TMDB missed by title and another provider supplied the imdb id', async () => {
    const asked: LookupIds[] = []
    const item = await run(asked)
    expect(item?.tmdbId).toBe(603)
    expect(asked).toEqual([{ tvdbId: null, imdbId: 'tt1', tmdbId: null }])
  })
})
