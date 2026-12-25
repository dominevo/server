import type {
  MediaAgeStep,
  MediaBrowseFacets,
  MediaBrowseFilters,
  MediaBrowseLetter,
  MediaBrowseSection,
  MediaBrowseSort,
  MediaItemKind,
  MediaWatchState,
} from '@dominevo/types'
import { MEDIA_WATCH_STATES } from '@dominevo/types'
import { z } from 'zod'
import { genresIn } from './item-text.js'
import { compareIds, type LanguageText } from './language-text.js'
import type { IndexedTitle } from './library-index.js'
import { type TitleWatchMap, UNWATCHED } from './watch-state.js'

/**
 * One page of a section: filter, count, order, cut. Pure, over what the caller may see
 * (`PersonView`), so the list, its counts and its letters can never disagree about who sees what.
 */

export const BROWSE_DEFAULT_LIMIT = 60
export const DEFAULT_BROWSE_SORT: MediaBrowseSort = { by: 'title', direction: 'asc' }

const SECTION_KINDS: Readonly<Record<MediaBrowseSection, readonly MediaItemKind[]>> = {
  series: ['series'],
  movies: ['movie'],
  videos: ['album', 'video'],
  titles: ['series', 'movie'],
}

/** A section whose titles carry genres: a video has none, so it offers no genre filter. */
const GENRE_SECTIONS: ReadonlySet<MediaBrowseSection> = new Set(['series', 'movies', 'titles'])

/** What a browse reads: the titles the caller may see, their state for the caller, their text. */
export interface BrowseView {
  readonly titles: readonly IndexedTitle[]
  readonly watch: TitleWatchMap
  readonly text: LanguageText
}

/** The whole of a shelf of the home, in place of a section. */
export type BrowseShelf =
  | { readonly id: 'recent' }
  | {
      readonly id: 'continue'
      /** The titles the shelf draws from, with when each was last watched. */
      readonly watchedAt: ReadonlyMap<string, number>
    }

export interface BrowseRequest {
  readonly section: MediaBrowseSection
  readonly shelf?: BrowseShelf
  /** Only titles with something to play. */
  readonly playable?: boolean
  readonly sort?: MediaBrowseSort
  readonly filters?: MediaBrowseFilters
  readonly limit?: number
  readonly cursor?: string
}

export interface BrowseOutcome {
  /** The ids of the page, in list order. */
  readonly ids: readonly string[]
  readonly nextCursor: string | null
  readonly total: number
  readonly sectionTotal: number
  readonly facets: MediaBrowseFacets
  readonly letters: readonly MediaBrowseLetter[]
}

/** The cursor of a request cannot be read, or belongs to another order. */
export class BrowseCursorError extends Error {
  constructor() {
    super('bad-cursor')
    this.name = 'BrowseCursorError'
  }
}

/**
 * Where a list was left: the ordering values of the last title read, so the next page is "what
 * comes after these values" whatever was added or removed meanwhile, never "row number n".
 */
const CursorSchema = z.object({
  v: z.literal(1),
  b: z.enum(['title', 'added', 'year', 'watched']),
  d: z.enum(['asc', 'desc']),
  k: z.number().nullable(),
  t: z.string().max(300),
  i: z.string().max(200),
})
type Cursor = z.infer<typeof CursorSchema>

/** Sorts after every id: the far end of the titles sharing one ordering key. */
const ID_CEILING = '￿'

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

export function decodeCursor(text: string, sort: MediaBrowseSort): Cursor {
  let raw: unknown
  try {
    raw = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'))
  } catch {
    throw new BrowseCursorError()
  }
  const parsed = CursorSchema.safeParse(raw)
  if (!parsed.success || parsed.data.b !== sort.by || parsed.data.d !== sort.direction)
    throw new BrowseCursorError()
  return parsed.data
}

interface Facts {
  readonly title: IndexedTitle
  readonly state: MediaWatchState
  readonly genres: readonly string[]
  readonly decade: number | null
  /** The value the list is ordered by before the title; `null` goes last either way. */
  readonly primary: number | null
}

export function decadeOf(year: number | null): number | null {
  return year === null ? null : Math.floor(year / 10) * 10
}

/** `null` last whichever way the list runs: a title without a year is never the head of a list. */
function comparePrimary(a: number | null, b: number | null, direction: number): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return direction * (a - b)
}

function bump<K>(counts: Map<K, number>, key: K): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

/** Titles that start before the alphabet: digits and signs. */
export const LETTER_BEFORE = '#'
/** Titles that start after it: another script. */
export const LETTER_AFTER = '…'

/**
 * The entry of the letter rail a title is filed under: its first letter without its accent,
 * {@link LETTER_BEFORE} when it starts with a digit or a sign, {@link LETTER_AFTER} when it starts
 * in another script. `null` for a Latin letter outside A–Z (it sits among its neighbours and is
 * reached through them): an entry of its own would land in the middle of the alphabet.
 */
export function letterOf(
  key: string,
  compareKeys: (a: string, b: string) => number,
): string | null {
  const first = [...key][0] ?? ''
  const plain = first.normalize('NFD').charAt(0).toLowerCase()
  if (plain >= 'a' && plain <= 'z') return plain.toUpperCase()
  if (first === '' || compareKeys(first, 'a') < 0) return LETTER_BEFORE
  return compareKeys(first, 'z') > 0 ? LETTER_AFTER : null
}

/** Whether the list is about this title at all, before any filter: what its counts are over. */
function inScope(title: IndexedTitle, request: BrowseRequest): boolean {
  const { shelf } = request
  if (request.playable === true && !title.playable) return false
  if (shelf === undefined) return SECTION_KINDS[request.section].includes(title.kind)
  return shelf.id === 'recent' ? title.playable : shelf.watchedAt.has(title.id)
}

export function browseTitles(view: BrowseView, request: BrowseRequest): BrowseOutcome {
  const sort = request.sort ?? DEFAULT_BROWSE_SORT
  const filters = request.filters ?? {}
  const { text, watch } = view
  const continued = request.shelf?.id === 'continue' ? request.shelf.watchedAt : undefined
  const withGenres = GENRE_SECTIONS.has(request.section)
  const personId = filters.personId
  const direction = sort.direction === 'asc' ? 1 : -1
  // By title the direction turns the titles; under any other order titles stay A first.
  const titleDirection = sort.by === 'title' ? direction : 1

  const facts: Facts[] = []
  for (const title of view.titles) {
    if (!inScope(title, request)) continue
    if (personId !== undefined && !title.personIds.includes(personId)) continue
    const mine = watch.get(title.id) ?? UNWATCHED
    facts.push({
      title,
      // Listed as one to go on with, whatever the marks of its other episodes add up to.
      state: continued === undefined ? mine.state : 'inProgress',
      genres: withGenres ? genresIn(title.genres, text.requested, text.fallback) : [],
      decade: decadeOf(title.year),
      primary:
        sort.by === 'added'
          ? title.addedAt
          : sort.by === 'year'
            ? title.year
            : sort.by === 'watched'
              ? (continued?.get(title.id) ?? mine.lastWatchedAt)
              : null,
    })
  }

  const states = new Set(filters.states ?? [])
  const genres = new Set(withGenres ? (filters.genres ?? []) : [])
  const decades = new Set(filters.decades ?? [])
  const ages = new Set(filters.ages ?? [])
  const stateCounts = new Map<MediaWatchState, number>()
  const genreCounts = new Map<string, number>()
  const decadeCounts = new Map<number, number>()
  const ageCounts = new Map<MediaAgeStep, number>()
  const heldGenres = new Set<string>()
  const heldDecades = new Set<number>()
  const heldAges = new Set<MediaAgeStep>()
  const kept: Facts[] = []
  for (const fact of facts) {
    for (const genre of fact.genres) heldGenres.add(genre)
    const { age } = fact.title
    if (fact.decade !== null) heldDecades.add(fact.decade)
    if (age !== null) heldAges.add(age)
    const inState = states.size === 0 || states.has(fact.state)
    const inGenre = genres.size === 0 || fact.genres.some((genre) => genres.has(genre))
    const inDecade = decades.size === 0 || (fact.decade !== null && decades.has(fact.decade))
    const inAge = ages.size === 0 || (age !== null && ages.has(age))
    // Each field is counted under the OTHER fields' choices: the number is what ticking it shows.
    if (inGenre && inDecade && inAge) bump(stateCounts, fact.state)
    if (inState && inDecade && inAge) for (const genre of fact.genres) bump(genreCounts, genre)
    if (inState && inGenre && inAge && fact.decade !== null) bump(decadeCounts, fact.decade)
    if (inState && inGenre && inDecade && age !== null) bump(ageCounts, age)
    if (inState && inGenre && inDecade && inAge) kept.push(fact)
  }
  // A group lists every value this person's section holds, at zero when the other filters
  // leave it nothing: a group never vanishes because of another one, and a chosen value can
  // always be unticked. A chosen value the section never holds is left out, so the app drops it
  // instead of showing a tick nobody can explain (a genre stored under another language).
  for (const genre of heldGenres) if (!genreCounts.has(genre)) genreCounts.set(genre, 0)
  for (const decade of heldDecades) if (!decadeCounts.has(decade)) decadeCounts.set(decade, 0)
  for (const age of heldAges) if (!ageCounts.has(age)) ageCounts.set(age, 0)

  kept.sort(
    (a, b) =>
      comparePrimary(a.primary, b.primary, direction) ||
      titleDirection * (text.rank(a.title) - text.rank(b.title)),
  )

  const cursorOf = (fact: Facts): Cursor => ({
    v: 1,
    b: sort.by,
    d: sort.direction,
    k: fact.primary,
    t: text.key(fact.title),
    i: fact.title.id,
  })
  /** Negative when `fact` comes after the cursor in this list. */
  const cursorBefore = (cursor: Cursor, fact: Facts): number =>
    comparePrimary(cursor.k, fact.primary, direction) ||
    titleDirection *
      (text.compareKeys(cursor.t, text.key(fact.title)) || compareIds(cursor.i, fact.title.id))

  let start = 0
  if (request.cursor !== undefined) {
    const cursor = decodeCursor(request.cursor, sort)
    let low = 0
    let high = kept.length
    while (low < high) {
      const middle = (low + high) >>> 1
      const fact = kept[middle]
      if (fact !== undefined && cursorBefore(cursor, fact) < 0) high = middle
      else low = middle + 1
    }
    start = low
  }
  const end = start + (request.limit ?? BROWSE_DEFAULT_LIMIT)
  const page = kept.slice(start, end)
  const last = page.at(-1)

  const letters: MediaBrowseLetter[] = []
  if (sort.by === 'title') {
    const seen = new Set<string>()
    for (const fact of kept) {
      const key = text.key(fact.title)
      const letter = letterOf(key, text.compareKeys)
      if (letter === null || seen.has(letter)) continue
      seen.add(letter)
      letters.push({
        letter,
        // Just before the first title of the letter: no id sorts before '' going up, none after the ceiling going down.
        cursor: encodeCursor({
          v: 1,
          b: 'title',
          d: sort.direction,
          k: null,
          t: key,
          i: direction === 1 ? '' : ID_CEILING,
        }),
      })
    }
  }

  return {
    ids: page.map((fact) => fact.title.id),
    nextCursor: last !== undefined && end < kept.length ? encodeCursor(cursorOf(last)) : null,
    total: kept.length,
    sectionTotal: facts.length,
    facets: {
      states: MEDIA_WATCH_STATES.map((value) => ({ value, count: stateCounts.get(value) ?? 0 })),
      genres: [...genreCounts]
        .map(([value, count]) => ({ value, count }))
        // By name, not by count: a row must not move under the pointer when another is ticked.
        .toSorted((a, b) => text.compareKeys(a.value, b.value)),
      decades: [...decadeCounts]
        .map(([value, count]) => ({ value, count }))
        .toSorted((a, b) => b.value - a.value),
      ages: [...ageCounts]
        .map(([value, count]) => ({ value, count }))
        .toSorted((a, b) => a.value - b.value),
    },
    letters,
  }
}
