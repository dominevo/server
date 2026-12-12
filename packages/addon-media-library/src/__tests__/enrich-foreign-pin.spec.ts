import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { MatchCache } from '../match-cache.js'
import type { MetadataProvider, ProviderMatch } from '../metadata.js'
import type { PinnedIds } from '../pins.js'
import { newItem } from '../new-item.js'
import type { LocalReader } from '../sidecars.js'
import { recordingLogger } from './helpers.js'

const EMPTY_READER: LocalReader = {
  list: async () => new Map(),
  nfo: async () => null,
}

const hit: ProviderMatch = {
  providerId: 'tmdb',
  remoteId: '283984',
  title: "Fate/stay night: Heaven's Feel I. Presage Flower",
  year: 2017,
  overview: null,
  tvdbId: null,
  tmdbId: 283984,
  imdbId: null,
  poster: null,
  fanart: null,
}

const run = async (pin: PinnedIds) => {
  let searches = 0
  const tmdb: MetadataProvider = {
    id: 'tmdb',
    kinds: ['movie'],
    lookupBy: ['tmdbId', 'imdbId', 'tvdbId'],
    identify: async () => {
      searches += 1
      return hit
    },
    lookup: async (_kind, ids) => (ids.tmdbId === 283984 ? hit : null),
    episodes: async () => [],
  }
  const logger = recordingLogger()
  const [item] = await enrichItems(
    [
      newItem({
        id: 'm',
        kind: 'movie',
        title: "Fate+stay night - Heaven's Feel I Presage Flower",
        year: 2017,
        sourceId: 'folder',
        topLevel: true,
      }),
    ],
    DEFAULT_STEPS,
    {
      reader: EMPTY_READER,
      providers: [tmdb],
      images: [],
      cache: new MatchCache(() => 0),
      logger,
      pins: new Map([['m', pin]]),
    },
  )
  return { item, searches: () => searches, logger }
}

describe('a pin and the provider that cannot resolve its ids', () => {
  it('asks by title when the pin holds only a tvdb id and TMDB finds no movie by it', async () => {
    const { item, searches, logger } = await run({ tvdbId: 8668, tmdbId: null, imdbId: null })
    expect(item?.tmdbId).toBe(283984)
    expect(searches()).toBe(1)
    expect(logger.lines.some((l) => l.message.includes('pin of foreign ids'))).toBe(true)
  })

  it('keeps a pin holding the provider own id final: no title search', async () => {
    const { item, searches } = await run({ tvdbId: null, tmdbId: 999, imdbId: null })
    expect(searches()).toBe(0)
    expect(item?.tmdbId).not.toBe(283984)
  })
})
