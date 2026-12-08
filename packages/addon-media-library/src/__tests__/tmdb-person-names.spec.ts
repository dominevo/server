import { describe, expect, it } from 'vitest'
import { createPersonNames, PERSON_NAMES_DECLARATION, type PersonNames } from '../person-names.js'
import type { RemoteFetch } from '../remote-fetch.js'
import { createTmdbProvider, PERSON_LOOKUPS_PER_REQUEST } from '../tmdb.js'
import { openRealDb, recordingLogger } from './helpers.js'

const KANA = (n: number): string => `ひがし${'あ'.repeat(n)}`

function movieWith(cast: readonly { id: number; name: string }[]) {
  return {
    id: 7,
    title: 'Made Up',
    release_date: '2001-01-01',
    credits: {
      cast: cast.map((c, order) => ({
        id: c.id,
        name: c.name,
        original_name: c.name,
        character: 'X',
        order,
      })),
      crew: [],
    },
  }
}

interface World {
  readonly fetch: RemoteFetch
  readonly personCalls: string[]
  readonly failing: Set<number>
  readonly missing: Set<number>
}

function world(movie: unknown, aliases: Readonly<Record<number, readonly string[]>>): World {
  const personCalls: string[] = []
  const failing = new Set<number>()
  const missing = new Set<number>()
  const fetch: RemoteFetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/3/movie/7') return Buffer.from(JSON.stringify(movie))
    const person = /^\/3\/person\/(\d+)$/.exec(path)
    if (person?.[1] !== undefined) {
      const id = Number(person[1])
      personCalls.push(path)
      // Slow enough that a second request arrives while this one is still in flight.
      await new Promise((done) => setTimeout(done, 5))
      if (missing.has(id)) throw new Error('HTTP 404')
      if (failing.has(id)) throw new Error('HTTP 500')
      return Buffer.from(JSON.stringify({ id, also_known_as: aliases[id] ?? [] }))
    }
    throw new Error('HTTP 404')
  }
  return { fetch, personCalls, failing, missing }
}

const memory = (): PersonNames => {
  const rows = new Map<number, string | null>()
  return {
    known: async (id) => rows.get(id),
    remember: async (entries) => {
      for (const [id, latin] of entries) rows.set(id, latin)
    },
  }
}

const castNames = async (w: World, people: PersonNames, logger = recordingLogger()) => {
  const match = await createTmdbProvider({ fetch: w.fetch, token: 't', people, logger }).lookup?.(
    'movie',
    { tmdbId: 7, imdbId: null, tvdbId: null },
  )
  return match?.details?.cast.map((c) => c.name)
}

describe('tmdb person names', () => {
  it('replaces a non-Latin name with the first Latin alias of the person record', async () => {
    const w = world(movieWith([{ id: 1, name: KANA(1) }]), {
      1: ['ひがしあ', '東あ', 'Higashi Aa-Maru', 'Other Name'],
    })
    expect(await castNames(w, memory())).toEqual(['Higashi Aa-Maru'])
  })

  it('never asks about a Latin name', async () => {
    const w = world(movieWith([{ id: 1, name: 'Made Up Person' }]), {})
    expect(await castNames(w, memory())).toEqual(['Made Up Person'])
    expect(w.personCalls).toEqual([])
  })

  it('serves the second request from the store, a positive and a negative answer alike', async () => {
    const w = world(
      movieWith([
        { id: 1, name: KANA(1) },
        { id: 2, name: KANA(2) },
      ]),
      { 1: ['Romaji One'], 2: ['東'] },
    )
    const people = memory()
    expect(await castNames(w, people)).toEqual(['Romaji One', KANA(2)])
    expect(w.personCalls).toHaveLength(2)
    expect(await castNames(w, people)).toEqual(['Romaji One', KANA(2)])
    expect(w.personCalls).toHaveLength(2)
  })

  it('does not remember a failed lookup, so it is retried', async () => {
    const w = world(movieWith([{ id: 1, name: KANA(1) }]), { 1: ['Romaji One'] })
    w.failing.add(1)
    const people = memory()
    expect(await castNames(w, people)).toEqual([KANA(1)])
    w.failing.delete(1)
    expect(await castNames(w, people)).toEqual(['Romaji One'])
    expect(w.personCalls).toHaveLength(2)
  })

  it('looks up at most the first people by billing order in one request', async () => {
    const cast = Array.from({ length: PERSON_LOOKUPS_PER_REQUEST + 5 }, (_, i) => ({
      id: i + 1,
      name: KANA(i + 1),
    }))
    const aliases = Object.fromEntries(cast.map((c) => [c.id, [`Person ${c.id}`]]))
    const w = world(movieWith(cast), aliases)
    const logger = recordingLogger()
    const names = await castNames(w, memory(), logger)
    expect(w.personCalls).toHaveLength(PERSON_LOOKUPS_PER_REQUEST)
    expect(names?.[0]).toBe('Person 1')
    expect(names?.[PERSON_LOOKUPS_PER_REQUEST]).toBe(KANA(PERSON_LOOKUPS_PER_REQUEST + 1))
    expect(logger.lines.some((l) => l.level === 'debug' && /looked up 20/.test(l.message))).toBe(
      true,
    )
  })

  it('remembers a person TMDB does not know (404) as having no Latin form', async () => {
    const w = world(movieWith([{ id: 1, name: KANA(1) }]), {})
    w.missing.add(1)
    const people = memory()
    expect(await castNames(w, people)).toEqual([KANA(1)])
    expect(await castNames(w, people)).toEqual([KANA(1)])
    expect(w.personCalls).toHaveLength(1)
  })

  it('asks once when two concurrent requests share a person', async () => {
    const w = world(movieWith([{ id: 1, name: KANA(1) }]), { 1: ['Romaji One'] })
    const people = memory()
    const provider = createTmdbProvider({ fetch: w.fetch, token: 't', people })
    const ask = () => provider.lookup?.('movie', { tmdbId: 7, imdbId: null, tvdbId: null })
    const answers = await Promise.all([ask(), ask()])
    const both = answers.map((match) => match?.details?.cast.map((c) => c.name))
    expect(both).toEqual([['Romaji One'], ['Romaji One']])
    expect(w.personCalls).toHaveLength(1)
  })

  it('keeps the credit names when the store cannot be read, and recovers on the next request', async () => {
    const w = world(movieWith([{ id: 1, name: KANA(1) }]), { 1: ['Romaji One'] })
    const real = await openRealDb()
    try {
      // The collection is not declared yet: the first read throws.
      const people = createPersonNames(real.db)
      expect(await castNames(w, people)).toEqual([KANA(1)])
      await real.db.declare(PERSON_NAMES_DECLARATION)
      expect(await castNames(w, people)).toEqual(['Romaji One'])
    } finally {
      real.close()
    }
  })

  it('persists across a restart through the real store', async () => {
    const real = await openRealDb()
    try {
      await real.db.declare(PERSON_NAMES_DECLARATION)
      const w = world(movieWith([{ id: 1, name: KANA(1) }]), { 1: ['Romaji One'] })
      expect(await castNames(w, createPersonNames(real.db))).toEqual(['Romaji One'])
      expect(await castNames(w, createPersonNames(real.db))).toEqual(['Romaji One'])
      expect(w.personCalls).toHaveLength(1)
    } finally {
      real.close()
    }
  })
})
