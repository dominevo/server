import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { MatchCache } from '../match-cache.js'
import type { MetadataProvider, ProviderMatch } from '../metadata.js'
import { newItem } from '../new-item.js'
import type { LocalReader } from '../sidecars.js'
import { recordingAudit, recordingLogger } from './helpers.js'

const EMPTY_READER: LocalReader = { list: async () => new Map(), nfo: async () => null }

const found: ProviderMatch = {
  providerId: 'tmdb',
  remoteId: '603',
  title: 'X',
  year: 2026,
  overview: null,
  tvdbId: null,
  tmdbId: 603,
  imdbId: null,
  poster: null,
  fanart: null,
}

const identifyRows = async (kind: 'series' | 'movie', identify: MetadataProvider['identify']) => {
  const audit = recordingAudit()
  const provider: MetadataProvider = {
    id: 'tmdb',
    kinds: ['series', 'movie'],
    identify,
    episodes: async () => [],
  }
  await enrichItems(
    [newItem({ id: 'i1', kind, title: 'X', sourceId: 'folder', topLevel: true })],
    DEFAULT_STEPS,
    {
      reader: EMPTY_READER,
      providers: [provider],
      images: [],
      cache: new MatchCache(() => 0),
      logger: recordingLogger(),
      audit,
    },
  )
  return audit.events.filter((e) => e.action === 'identify')
}

describe('the identify audit row (noteIdentify)', () => {
  it('an answer is ok, with the provider and the id it found', async () => {
    const rows = await identifyRows('series', async () => found)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      outcome: 'ok',
      subject: { kind: 'series', id: 'i1' },
      detail: { provider: 'tmdb', mode: 'title', tmdbId: 603 },
    })
  })

  it('an answer of nothing is skipped (no-match), not absent', async () => {
    const rows = await identifyRows('series', async () => null)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ outcome: 'skipped', reason: 'no-match' })
  })

  it('a provider that throws is a failed row with its message', async () => {
    const rows = await identifyRows('series', async () => {
      throw new Error('tmdb down')
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ outcome: 'failed', reason: 'tmdb down' })
  })

  it('a movie is recorded the same way', async () => {
    const rows = await identifyRows('movie', async () => found)
    expect(rows[0]).toMatchObject({ outcome: 'ok', subject: { kind: 'movie', id: 'i1' } })
  })
})
