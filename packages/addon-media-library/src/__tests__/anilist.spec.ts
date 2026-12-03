import { describe, expect, it } from 'vitest'
import { createAnilistProvider } from '../anilist.js'
import { fakeFetch } from './provider-fake.js'

const media = (over: Record<string, unknown>) => ({
  id: 1,
  seasonYear: 2013,
  startDate: { year: 2013 },
  title: { romaji: 'Shingeki no Kyojin', english: 'Attack on Titan', native: '進撃の巨人' },
  synonyms: ['AoT'],
  description: 'Humans <i>hide</i> behind walls.<br><br>Then &quot;it&quot; breaks.',
  coverImage: { extraLarge: 'https://s4/cover.jpg' },
  bannerImage: 'https://s4/banner.jpg',
  ...over,
})
const answer = (...list: unknown[]) => ({ data: { Page: { media: list } } })

describe('anilist provider', () => {
  it('identifies an anime by exact title (any alias), strips the HTML and maps the pictures', async () => {
    const { fetch, calls } = fakeFetch(() => answer(media({})))
    const provider = createAnilistProvider({ fetch })
    const match = await provider.identify('series', 'attack on titan', 2013)
    expect(match).toEqual({
      providerId: 'anilist',
      remoteId: '1',
      title: 'Attack on Titan',
      year: 2013,
      overview: 'Humans hide behind walls.\n\nThen "it" breaks.',
      tvdbId: null,
      tmdbId: null,
      imdbId: null,
      poster: 'https://s4/cover.jpg',
      fanart: 'https://s4/banner.jpg',
    })
    expect((await provider.identify('series', 'AoT', null))?.remoteId).toBe('1')
    expect((await provider.identify('series', '進撃の巨人', null))?.remoteId).toBe('1')
    const sent = JSON.parse(calls[0]?.init?.body ?? '{}')
    expect(sent.variables).toEqual({
      search: 'attack on titan',
      formats: ['TV', 'TV_SHORT', 'ONA'],
      year: 2013,
    })
    expect(calls[0]?.url).toBe('https://graphql.anilist.co')
  })

  it('asks for movie formats for a movie and omits the year when unknown', async () => {
    const { fetch, calls } = fakeFetch(() => answer())
    await createAnilistProvider({ fetch }).identify('movie', 'Your Name', null)
    expect(JSON.parse(calls[0]?.init?.body ?? '{}').variables).toEqual({
      search: 'Your Name',
      formats: ['MOVIE'],
    })
  })

  it('answers null when nothing, or more than one entry, carries the title', async () => {
    const other = media({
      id: 2,
      title: { romaji: 'Attack on Titan: Junior High', english: null, native: null },
      synonyms: [],
    })
    const twins = media({
      id: 3,
      title: { romaji: 'Attack on Titan', english: null, native: null },
      synonyms: [],
    })
    const provider = (list: unknown[]) =>
      createAnilistProvider({ fetch: fakeFetch(() => answer(...list)).fetch })
    expect(await provider([other]).identify('series', 'Attack on Titan', null)).toBeNull()
    expect(
      await provider([media({}), twins]).identify('series', 'Attack on Titan', null),
    ).toBeNull()
    expect(await provider([]).identify('series', 'Attack on Titan', null)).toBeNull()
  })

  it('has no episode titles and a 429 is a plain failure, asked once', async () => {
    const limited = fakeFetch(() => 429)
    const provider = createAnilistProvider({ fetch: limited.fetch })
    await expect(provider.identify('series', 'X', null)).rejects.toThrow('HTTP 429')
    expect(limited.calls).toHaveLength(1)
    const match = await createAnilistProvider({
      fetch: fakeFetch(() => answer(media({}))).fetch,
    }).identify('series', 'Attack on Titan', null)
    expect(
      await provider.episodes(
        match ??
          (() => {
            throw new Error('no match')
          })(),
      ),
    ).toEqual([])
  })
})
