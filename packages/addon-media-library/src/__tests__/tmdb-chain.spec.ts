import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { MatchCache } from '../match-cache.js'
import { newItem } from '../new-item.js'
import type { RemoteFetch } from '../remote-fetch.js'
import { MediaLibrarySettingsSchema, resolveMetadataSteps, resolveSources } from '../settings.js'
import { providerRowsWith } from './provider-rows.js'
import { createTmdbProvider } from '../tmdb.js'
import { recordingLogger } from './helpers.js'
import type { LocalReader } from '../sidecars.js'

const EMPTY_READER: LocalReader = {
  list: async () => new Map(),
  nfo: async () => null,
}
const MOVIE = {
  id: 603,
  title: 'The Matrix',
  release_date: '1999-03-30',
  overview: 'A hacker learns.',
  poster_path: '/p.jpg',
}

function chain(
  fetch: RemoteFetch,
  pins?: Map<string, { tvdbId: number | null; tmdbId: number | null; imdbId: string | null }>,
) {
  const logger = recordingLogger()
  const run = (titles: readonly string[]) =>
    enrichItems(
      titles.map((title, index) =>
        newItem({
          id: `m${index}`,
          kind: 'movie',
          title,
          sourceId: 'folder',
          topLevel: true,
        }),
      ),
      DEFAULT_STEPS,
      {
        reader: EMPTY_READER,
        providers: [createTmdbProvider({ fetch, token: 'tok' })],
        cache: new MatchCache(() => 0),
        logger,
        ...(pins === undefined ? {} : { pins }),
      },
    )
  return { run, logger }
}

describe('tmdb in the metadata chain', () => {
  it('fills a movie nobody else knows', async () => {
    const { run } = chain(async (url) => {
      const path = new URL(url).pathname
      return Buffer.from(
        JSON.stringify(
          path === '/3/search/movie'
            ? {
                results: [{ id: 603, title: 'The Matrix', release_date: '1999-03-30' }],
              }
            : MOVIE,
        ),
      )
    })
    const [item] = await run(['The Matrix'])
    expect(item?.overview).toBe('A hacker learns.')
    expect(item?.tmdbId).toBe(603)
    expect(item?.posterSource).toBe('https://image.tmdb.org/t/p/w500/p.jpg')
  })

  it('goes straight to /movie/{id} for a pinned tmdb id', async () => {
    const paths: string[] = []
    const { run } = chain(
      async (url) => {
        paths.push(new URL(url).pathname)
        return Buffer.from(JSON.stringify(MOVIE))
      },
      new Map([['m0', { tvdbId: null, tmdbId: 603, imdbId: null }]]),
    )
    const [item] = await run(['Whatever the file says'])
    expect(paths).toEqual(['/3/movie/603'])
    expect(item?.title).toBe('The Matrix')
  })

  it('logs a rejected token once and stops asking for the rest of the scan', async () => {
    let calls = 0
    const { run, logger } = chain(async () => {
      calls += 1
      throw new Error('HTTP 401')
    })
    await run(['A', 'B', 'C'])
    expect(calls).toBe(1)
    const warnings = logger.lines.filter((l) => l.level === 'warn')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('TMDB token rejected')
  })

  it('is in the chain only with a token, at the place of its row', () => {
    const off = MediaLibrarySettingsSchema.parse({})
    const on = MediaLibrarySettingsSchema.parse({
      metadataProviders: providerRowsWith({ keys: { tmdb: 'tok' } }),
    })
    expect(resolveMetadataSteps(off)).not.toContain('tmdb')
    expect(resolveMetadataSteps(on)).toEqual(['local', 'arr', 'tmdb', 'tvmaze'])
    expect(resolveSources(on).tmdbToken).toBe('tok')
    const switchedOff = MediaLibrarySettingsSchema.parse({
      metadataProviders: providerRowsWith({
        keys: { tmdb: 'tok' },
        on: { tmdb: false },
      }),
    })
    expect(resolveMetadataSteps(switchedOff)).not.toContain('tmdb')
    expect(resolveSources(switchedOff).tmdbToken).toBe('')
  })
})
