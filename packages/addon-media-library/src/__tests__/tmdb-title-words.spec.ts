import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { MatchCache } from '../match-cache.js'
import type { MetadataProvider } from '../metadata.js'
import { newItem } from '../new-item.js'
import type { RemoteFetch } from '../remote-fetch.js'
import type { LocalReader } from '../sidecars.js'
import { createTmdbProvider } from '../tmdb.js'
import { recordingLogger } from './helpers.js'

const TOKEN = 'eyJ.secret-read-token.sig'

function tmdbWith(resultTitle: string) {
  const fetch: RemoteFetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/3/search/movie') {
      return Buffer.from(
        JSON.stringify({ results: [{ id: 9, title: resultTitle, release_date: '2016-01-01' }] }),
      )
    }
    if (path === '/3/movie/9') {
      return Buffer.from(
        JSON.stringify({ id: 9, title: resultTitle, release_date: '2016-01-01', overview: 'o' }),
      )
    }
    throw new Error('HTTP 404')
  }
  return createTmdbProvider({ fetch, token: TOKEN })
}

describe('tmdb identify compares titles by their words', () => {
  it('matches a folder name whose separators differ from the catalog title', async () => {
    const match = await tmdbWith('Fate/Grand Order: First Order').identify(
      'movie',
      'Fate+Grand Order -First Order',
      2016,
    )
    expect(match?.tmdbId).toBe(9)
    expect(match?.title).toBe('Fate/Grand Order: First Order')
  })

  it('does not match the same words in another order', async () => {
    const match = await tmdbWith('Order First: Fate/Grand Order').identify(
      'movie',
      'Fate+Grand Order -First Order',
      2016,
    )
    expect(match).toBeNull()
  })
})

describe('a miss cached by the old matcher is asked again', () => {
  const reader: LocalReader = { list: async () => new Map(), nfo: async () => null }
  it('retries instead of serving the old miss', async () => {
    const cache = new MatchCache(() => 0)
    let asked = 0
    const provider: MetadataProvider = {
      id: 'tmdb',
      kinds: ['movie'],
      identify: async () => {
        asked += 1
        return null
      },
      episodes: async () => [],
    }
    // The key the previous matcher wrote for this title.
    cache.putMatch('tmdb:id:movie:fate+grand order -first order:2016', { found: false })
    await enrichItems(
      [
        newItem({
          id: 'm',
          kind: 'movie',
          title: 'Fate+Grand Order -First Order',
          year: 2016,
          sourceId: 'folder',
          topLevel: true,
        }),
      ],
      DEFAULT_STEPS,
      { reader, providers: [provider], images: [], cache, logger: recordingLogger() },
    )
    expect(asked).toBe(1)
  })
})
