import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { parseItemDetails, parseSummary, type MediaItemDetails } from '../media-model.js'
import {
  castInitials,
  castRowVisible,
  detailFacts,
  dropFromWatchlist,
  episodeSeriesIds,
  liveWatchlisted,
  stampWatchlisted,
  toggleWatchlistOptimistically,
  watchlistMenuEntry,
  watchlistRefFor,
} from '../media-watchlist.js'

const KEYS = { all: ['v2', 'media'], list: ['v2', 'media', 'watchlist'] } as const

function row(id: string, kind: 'series' | 'movie' | 'episode', watchlisted?: boolean) {
  return {
    id,
    kind,
    title: id,
    year: null,
    seriesId: kind === 'episode' ? 's1' : null,
    seasonNumber: null,
    episodeNumber: null,
    posterPath: null,
    addedAt: 1,
    durationMs: null,
    playable: true,
    progress: null,
    ...(watchlisted === undefined ? {} : { watchlisted }),
  }
}

const EMPTY: MediaItemDetails = {
  itemId: 's1',
  genres: [],
  runtimeMinutes: null,
  certification: null,
  creators: [],
  directors: [],
  writers: [],
  cast: [],
  guestStars: [],
}

describe('the long-press menu entry', () => {
  it('is offered for a series and a movie, in the direction that flips the state', () => {
    expect(watchlistMenuEntry({ kind: 'series', on: false })).toBe('add')
    expect(watchlistMenuEntry({ kind: 'movie', on: true })).toBe('remove')
  })
  it('is never offered for an episode', () => {
    expect(watchlistMenuEntry({ kind: 'episode', on: false })).toBeNull()
    expect(watchlistMenuEntry({ kind: 'episode', on: true })).toBeNull()
  })
  it('an episode whose series state is unknown offers no entry — never a default "Add"', () => {
    expect(watchlistRefFor(row('e1', 'episode'), undefined)).toBeNull()
  })
  it('an episode poster toggles its series, using the series state', () => {
    expect(watchlistRefFor(row('e1', 'episode'), { watchlisted: true })).toEqual({
      itemId: 's1',
      kind: 'series',
      on: true,
    })
    expect(watchlistRefFor(row('e1', 'episode'), {})).toEqual({
      itemId: 's1',
      kind: 'series',
      on: false,
    })
    expect(watchlistRefFor(row('m1', 'movie', true), undefined)).toEqual({
      itemId: 'm1',
      kind: 'movie',
      on: true,
    })
    expect(watchlistRefFor({ ...row('e1', 'episode'), seriesId: null }, undefined)).toBeNull()
  })
})

describe('stamping a toggle on cached answers', () => {
  it('stamps rows in a list, a page and a continue entry, leaving others alone', () => {
    const page = { items: [row('a', 'series', false), row('b', 'movie', false)], total: 2 }
    const next = stampWatchlisted(page, 'a', true) as typeof page
    expect(next.items[0]?.watchlisted).toBe(true)
    expect(next.items[1]).toBe(page.items[1])
    const cont = [{ item: row('a', 'series', false), progress: null }]
    expect((stampWatchlisted(cont, 'a', true) as typeof cont)[0]?.item.watchlisted).toBe(true)
  })
  it('returns the same reference when nothing carries the item', () => {
    const list = [row('b', 'movie', false)]
    expect(stampWatchlisted(list, 'zzz', true)).toBe(list)
  })
  it('removal drops the row and the total', () => {
    const page = { items: [row('a', 'series', true), row('b', 'movie', true)], total: 2 }
    expect(dropFromWatchlist(page, 'a')).toEqual({ items: [page.items[1]], total: 1 })
  })
})

describe('the optimistic toggle', () => {
  function seeded(): QueryClient {
    const qc = new QueryClient()
    qc.setQueryData(['v2', 'media', 'item', 'a', 'en'], row('a', 'series', false))
    qc.setQueryData(['v2', 'media', 'watchlist', 'en'], {
      items: [row('a', 'series', true)],
      total: 1,
    })
    return qc
  }
  it('flips the cache before the hub answers', async () => {
    const qc = seeded()
    let seenDuringWrite: unknown
    const out = await toggleWatchlistOptimistically(qc, KEYS, 'a', true, async () => {
      seenDuringWrite = qc.getQueryData(['v2', 'media', 'item', 'a', 'en'])
      return true
    })
    expect(out).toBe('held')
    expect(seenDuringWrite).toMatchObject({ watchlisted: true })
  })
  it('puts every answer back when the write fails', async () => {
    const qc = seeded()
    const before = qc.getQueryData(['v2', 'media', 'item', 'a', 'en'])
    const out = await toggleWatchlistOptimistically(qc, KEYS, 'a', true, async () => {
      throw new Error('refused')
    })
    expect(out).toBe('failed')
    expect(qc.getQueryData(['v2', 'media', 'item', 'a', 'en'])).toEqual(before)
    expect(qc.getQueryData(['v2', 'media', 'item', 'a', 'en'])).toMatchObject({
      watchlisted: false,
    })
  })
  it('a removal that fails brings the row back to My list', async () => {
    const qc = seeded()
    await toggleWatchlistOptimistically(qc, KEYS, 'a', false, async () => {
      throw new Error('refused')
    })
    expect(
      qc.getQueryData<{ items: unknown[] }>(['v2', 'media', 'watchlist', 'en'])?.items,
    ).toHaveLength(1)
  })
  it('a removal that holds takes the row off the shelf at once', async () => {
    const qc = seeded()
    let during: number | undefined
    await toggleWatchlistOptimistically(qc, KEYS, 'a', false, async () => {
      during = qc.getQueryData<{ items: unknown[] }>(['v2', 'media', 'watchlist', 'en'])?.items
        .length
      return false
    })
    expect(during).toBe(0)
  })
})

describe('which series the home asks for', () => {
  it('includes the series behind episodes of any shelf, never a movie or a series row', () => {
    expect(
      episodeSeriesIds([row('e1', 'episode'), row('m1', 'movie'), row('s9', 'series')]),
    ).toEqual(['s1'])
  })
})

describe('one write per item, and a targeted rollback', () => {
  const ITEM = ['v2', 'media', 'item', 'a', 'en']
  const CONT = ['v2', 'media', 'continue', 'en']
  function seeded(): QueryClient {
    const qc = new QueryClient()
    qc.setQueryData(ITEM, row('a', 'series', false))
    qc.setQueryData(CONT, [{ item: { ...row('b', 'movie'), progress: null }, progress: null }])
    qc.setQueryData(['v2', 'media', 'watchlist', 'en'], {
      items: [row('a', 'series', true), row('c', 'movie', true)],
      total: 2,
    })
    return qc
  }
  it('a double tap sends one write', async () => {
    const qc = seeded()
    let writes = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => {
      release = r
    })
    const write = async (): Promise<boolean> => {
      writes += 1
      await gate
      return true
    }
    const first = toggleWatchlistOptimistically(qc, KEYS, 'a', true, write)
    await Promise.resolve()
    const second = await toggleWatchlistOptimistically(qc, KEYS, 'a', true, write)
    release()
    expect(second).toBe('busy')
    expect(await first).toBe('held')
    expect(writes).toBe(1)
    // the item is free again once the write settled
    expect(await toggleWatchlistOptimistically(qc, KEYS, 'a', false, async () => false)).toBe(
      'held',
    )
  })
  it('a rollback keeps a progress change made while the write was in flight', async () => {
    const qc = seeded()
    const out = await toggleWatchlistOptimistically(qc, KEYS, 'a', true, async () => {
      qc.setQueryData(ITEM, {
        ...(qc.getQueryData(ITEM) as object),
        progress: { itemId: 'a', positionMs: 5, durationMs: 9, updatedAt: 1, watched: false },
      })
      throw new Error('refused')
    })
    expect(out).toBe('failed')
    expect(qc.getQueryData(ITEM)).toMatchObject({ watchlisted: false, progress: { positionMs: 5 } })
  })
  it('a failed removal brings back only that row, at its place, and leaves the others as they changed', async () => {
    const qc = seeded()
    await toggleWatchlistOptimistically(qc, KEYS, 'a', false, async () => {
      qc.setQueryData(['v2', 'media', 'watchlist', 'en'], {
        items: [row('c', 'movie', true), row('d', 'movie', true)],
        total: 2,
      })
      throw new Error('refused')
    })
    const ids = qc
      .getQueryData<{ items: { id: string }[] }>(['v2', 'media', 'watchlist', 'en'])
      ?.items.map((r) => r.id)
    expect(ids).toEqual(['a', 'c', 'd'])
  })
  it('reads the live flag from the cache, not a captured value', () => {
    const qc = seeded()
    expect(liveWatchlisted(qc, KEYS.all, 'a')).toBe(false)
    qc.setQueryData(ITEM, row('a', 'series', true))
    expect(liveWatchlisted(qc, KEYS.all, 'a')).toBe(true)
    expect(liveWatchlisted(qc, KEYS.all, 'zzz')).toBeNull()
  })
})

describe('the cast row', () => {
  const person = { id: 1, name: 'Ada Lovelace', photoPath: null, character: 'Herself', order: 0 }
  it('is hidden without a cast, even with guest stars', () => {
    expect(castRowVisible(null)).toBe(false)
    expect(castRowVisible(EMPTY)).toBe(false)
    expect(castRowVisible({ ...EMPTY, guestStars: [person] })).toBe(false)
  })
  it('is drawn with a cast', () => {
    expect(castRowVisible({ ...EMPTY, cast: [person] })).toBe(true)
  })
  it('falls back to initials', () => {
    expect(castInitials('Ada Lovelace')).toBe('AL')
    expect(castInitials('Madonna')).toBe('M')
    expect(castInitials('  ')).toBe('')
  })
})

describe('the info facts', () => {
  it('hides every empty field', () => {
    expect(detailFacts(EMPTY)).toEqual([])
    expect(detailFacts(null)).toEqual([])
  })
  it('lists the known ones in order', () => {
    const facts = detailFacts({
      ...EMPTY,
      genres: ['Drama', 'Crime'],
      runtimeMinutes: 95,
      certification: 'TV-MA',
      directors: [{ id: 2, name: 'Jo Doe', photoPath: null }],
    })
    expect(facts).toEqual([
      { key: 'genres', value: 'Drama, Crime' },
      { key: 'runtime', value: '1h 35m' },
      { key: 'certification', value: 'TV-MA' },
      { key: 'directors', value: 'Jo Doe' },
    ])
  })
})

describe('reading the wire', () => {
  it('keeps the watchlisted flag only when the hub sent a boolean', () => {
    expect(parseSummary(row('a', 'series', true))?.watchlisted).toBe(true)
    expect(parseSummary(row('a', 'series'))).not.toHaveProperty('watchlisted')
  })
  it('parses details, orders the cast and drops nameless people', () => {
    const d = parseItemDetails({
      itemId: 's1',
      genres: ['Drama', 3],
      runtimeMinutes: 50,
      certification: null,
      creators: [{ id: 1, name: '', photoPath: null }],
      cast: [
        { id: 3, name: 'B', photoPath: null, character: null, order: 2 },
        { id: 4, name: 'A', photoPath: '/p/a.jpg', character: 'X', order: 1 },
      ],
    })
    expect(d?.genres).toEqual(['Drama'])
    expect(d?.creators).toEqual([])
    expect(d?.cast.map((c) => c.name)).toEqual(['A', 'B'])
    expect(parseItemDetails('nope')).toBeNull()
  })
})
