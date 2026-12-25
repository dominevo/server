import { describe, expect, it } from 'vitest'
import { heldBefore, heldPartsOf } from '../held-parts.js'
import { itemRow } from '../notifications/__tests__/support.js'
import type { ItemRow } from '../rows.js'

const movie = (id: string, over: Partial<ItemRow> = {}): ItemRow =>
  itemRow({ id, kind: 'movie', title: 'Il faro', year: 2026, ...over })
const series = (id: string, tmdbId: number | null, title = 'Costa Nord'): ItemRow =>
  itemRow({ id, kind: 'series', title, tmdbId, filePath: null })
const episode = (id: string, parentId: string, over: Partial<ItemRow> = {}): ItemRow =>
  itemRow({ id, kind: 'episode', title: 'x', parentId, seasonNumber: 1, episodeNumber: 2, ...over })

const held = (library: readonly ItemRow[], arrived: ItemRow, parent?: ItemRow): boolean =>
  heldBefore(
    heldPartsOf(library, () => true),
    arrived,
    parent,
  )

describe('what the library held before a scan', () => {
  it.each([
    ['the same TMDB id under another title', { title: 'The Lighthouse', tmdbId: 20 }, true],
    ['the same title and year, one without an id', { tmdbId: null }, true],
    ['two films of one name and year', { tmdbId: 21 }, false],
    ['another year', { tmdbId: null, year: 1999 }, false],
    ['a row without a file', { tmdbId: 20, filePath: null }, false],
  ])('a film: %s', (_name, old, expected) => {
    expect(held([movie('old', old)], movie('new', { tmdbId: 20 }))).toBe(expected)
  })

  it.each([
    ['another source with the same TMDB id', series('b', 10, 'North Coast'), {}, true],
    ['another source without an id, same name', series('b', null), {}, true],
    ['another series', series('b', 11), {}, false],
    ['another episode', series('b', 10), { episodeNumber: 3 }, false],
    ['no file', series('b', 10), { filePath: null }, false],
  ])('an episode: %s', (_name, parent, old, expected) => {
    const mine = series('a', 10)
    expect(held([parent, episode('old', 'b', old)], episode('new', 'a'), mine)).toBe(expected)
  })

  it('an episode without a number is never taken for another', () => {
    const none = { episodeNumber: null }
    const mine = series('a', 10)
    expect(held([mine, episode('o', 'a', none)], episode('n', 'a', none), mine)).toBe(false)
  })
})
