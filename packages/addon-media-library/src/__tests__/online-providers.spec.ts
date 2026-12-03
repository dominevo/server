import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { MatchCache } from '../match-cache.js'
import type { ImageProvider, MetadataProvider, ProviderMatch } from '../metadata.js'
import { newItem } from '../new-item.js'
import { onlineProviders } from '../scanner.js'
import type { LocalReader } from '../sidecars.js'
import {
  type MediaLibrarySettings,
  MediaLibrarySettingsSchema,
  resolveMetadataSteps,
  resolveSources,
} from '../settings.js'
import { recordingLogger } from './helpers.js'

const EMPTY_READER: LocalReader = { list: async () => new Map(), nfo: async () => null }
const settings = (over: Partial<MediaLibrarySettings> = {}): MediaLibrarySettings => ({
  ...MediaLibrarySettingsSchema.parse({}),
  ...over,
})
const match = (providerId: string, over: Partial<ProviderMatch>): ProviderMatch => ({
  providerId,
  remoteId: `${providerId}-1`,
  title: 'The Matrix',
  year: 1999,
  overview: null,
  tvdbId: null,
  tmdbId: null,
  imdbId: null,
  poster: null,
  fanart: null,
  ...over,
})
const provider = (id: string, found: ProviderMatch, asked: string[] = []): MetadataProvider => ({
  id,
  kinds: ['movie', 'series'],
  async identify() {
    asked.push(id)
    return found
  },
  async episodes() {
    return []
  },
})

describe('the online steps', () => {
  it('defaults to TMDB before TVmaze, then tvdb, omdb, anilist, fanart', () => {
    expect(DEFAULT_STEPS).toEqual([
      'local',
      'arr',
      'tmdb',
      'tvmaze',
      'tvdb',
      'omdb',
      'anilist',
      'fanart',
    ])
    const all = settings({
      tmdbToken: 't',
      tvdbApiKey: 'k',
      omdbApiKey: 'k',
      fanartApiKey: 'k',
      metadataAnilistEnabled: true,
    })
    expect(resolveMetadataSteps(all)).toEqual(DEFAULT_STEPS)
  })

  it('turns each step on only with its key or switch', () => {
    expect(resolveMetadataSteps(settings())).toEqual(['local', 'arr', 'tvmaze'])
    expect(resolveMetadataSteps(settings({ tvdbApiKey: 'k' }))).toContain('tvdb')
    expect(resolveMetadataSteps(settings({ omdbApiKey: 'k' }))).toContain('omdb')
    expect(resolveMetadataSteps(settings({ fanartApiKey: 'k' }))).toContain('fanart')
    expect(resolveMetadataSteps(settings({ metadataAnilistEnabled: true }))).toContain('anilist')
  })

  it('reads both saved legacy defaults as the new default order', () => {
    for (const metadataOrder of ['local,arr,tvmaze', 'local,arr,tvmaze,tmdb']) {
      expect(
        resolveMetadataSteps(settings({ metadataOrder, tmdbToken: 't', tvdbApiKey: 'k' })),
      ).toEqual(['local', 'arr', 'tmdb', 'tvmaze', 'tvdb'])
    }
    expect(
      resolveMetadataSteps(settings({ metadataOrder: 'tvmaze,local', tmdbToken: 't' })),
    ).toEqual(['tvmaze', 'local'])
  })

  it('hands the keys to the sources', () => {
    const sources = resolveSources(
      settings({ tvdbApiKey: 'a', omdbApiKey: 'b', fanartApiKey: 'c' }),
    )
    expect([sources.tvdbApiKey, sources.omdbApiKey, sources.fanartApiKey]).toEqual(['a', 'b', 'c'])
  })
})

describe('building the providers of a scan', () => {
  const fixed: MetadataProvider = provider('tvmaze', match('tvmaze', {}))
  const made = (id: string): MetadataProvider => provider(id, match(id, {}))
  const fanart: ImageProvider = {
    id: 'fanart',
    kinds: ['movie'],
    lookupBy: ['tmdbId'],
    images: async () => null,
  }
  const deps = {
    providers: [fixed],
    createTvdb: () => made('tvdb'),
    createOmdb: () => made('omdb'),
    createAnilist: () => made('anilist'),
    createFanart: () => fanart,
  }

  it('builds a keyed provider only when its key is set', () => {
    const none = onlineProviders(deps, resolveSources(settings()))
    expect(none.providers.map((entry) => entry.id)).toEqual(['tvmaze'])
    expect(none.images).toEqual([])
    const all = onlineProviders(
      deps,
      resolveSources(
        settings({
          tvdbApiKey: 'k',
          omdbApiKey: 'k',
          fanartApiKey: 'k',
          metadataAnilistEnabled: true,
        }),
      ),
    )
    expect(all.providers.map((entry) => entry.id)).toEqual(['tvmaze', 'tvdb', 'omdb', 'anilist'])
    expect(all.images.map((entry) => entry.id)).toEqual(['fanart'])
  })
})

describe('the chain with the new providers', () => {
  const run = async (
    steps: typeof DEFAULT_STEPS,
    providers: readonly MetadataProvider[],
    images: readonly ImageProvider[] = [],
  ) => {
    const [item] = await enrichItems(
      [
        newItem({
          id: 'm',
          kind: 'movie',
          title: 'The Matrix',
          sourceId: 'folder',
          topLevel: true,
        }),
      ],
      steps,
      {
        reader: EMPTY_READER,
        providers,
        images,
        cache: new MatchCache(() => 0),
        logger: recordingLogger(),
      },
    )
    return item
  }

  it('asks TMDB before TVmaze and keeps its answer per field', async () => {
    const asked: string[] = []
    const item = await run(DEFAULT_STEPS, [
      provider('tvmaze', match('tvmaze', { overview: 'tvmaze plot', poster: 'tvmaze.jpg' }), asked),
      provider('tmdb', match('tmdb', { overview: 'tmdb plot', tmdbId: 603 }), asked),
    ])
    expect(asked[0]).toBe('tmdb')
    expect(item?.overview).toBe('tmdb plot')
    expect(item?.posterSource).toBe('tvmaze.jpg')
  })

  it('takes only still-empty poster and fanart from an image provider, by the ids settled', async () => {
    const seen: string[] = []
    const fanart: ImageProvider = {
      id: 'fanart',
      kinds: ['movie', 'series'],
      lookupBy: ['tmdbId'],
      async images(_kind, ids) {
        seen.push(String(ids.tmdbId))
        return { poster: 'fanart-poster.jpg', fanart: 'fanart-bg.jpg' }
      },
    }
    const tmdb = provider(
      'tmdb',
      match('tmdb', { tmdbId: 603, overview: 'plot', poster: 'tmdb-poster.jpg' }),
    )
    const item = await run(DEFAULT_STEPS, [tmdb], [fanart])
    expect(seen).toEqual(['603'])
    expect(item?.posterSource).toBe('tmdb-poster.jpg')
    expect(item?.fanartSource).toBe('fanart-bg.jpg')
    expect(item?.overview).toBe('plot')
    // Nothing settled an id: an image provider cannot identify by title and is not asked.
    seen.length = 0
    const blind = await run(
      DEFAULT_STEPS,
      [provider('tmdb', match('tmdb', { overview: 'plot' }))],
      [fanart],
    )
    expect(seen).toEqual([])
    expect(blind?.fanartSource).toBeNull()
  })

  it('pauses an image provider after three failed calls in one scan', async () => {
    const calls: number[] = []
    const fanart: ImageProvider = {
      id: 'fanart',
      kinds: ['movie'],
      lookupBy: ['tmdbId'],
      async images() {
        calls.push(1)
        throw new Error('HTTP 500')
      },
    }
    const tmdb = provider('tmdb', match('tmdb', { tmdbId: 603 }))
    const items = await enrichItems(
      ['a', 'b', 'c', 'd'].map((id) =>
        newItem({ id, kind: 'movie', title: `The ${id}`, sourceId: 'folder', topLevel: true }),
      ),
      DEFAULT_STEPS,
      {
        reader: EMPTY_READER,
        providers: [
          {
            ...tmdb,
            identify: async (_k, title) => match('tmdb', { title, tmdbId: title.length }),
          },
        ],
        images: [fanart],
        cache: new MatchCache(() => 0),
        logger: recordingLogger(),
      },
    )
    expect(items).toHaveLength(4)
    expect(calls).toHaveLength(3)
  })
})
