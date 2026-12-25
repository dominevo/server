/**
 * media-browse — what the Series, Movies and Videos lists and the search ask the hub and read
 * back, pure. The hub filters, counts, sorts and pages (`mediaLibrary.browse`) and searches in
 * groups (`mediaLibrary.searchLibrary`); a hub that has neither is read through the older list
 * and search methods and the screen then shows the list without its controls.
 */
import type {
  MediaAgeStep,
  MediaBrowseFacets as HubFacets,
  MediaBrowseLetter,
  MediaBrowseSection,
  MediaBrowseSort,
  MediaBrowseSortBy,
  MediaEpisodeHit,
  MediaPersonHit,
  MediaWatchState,
} from '@dominevo/types'
import { isAgeStep } from './media-age.js'
import {
  parseSummary,
  type MediaItemSummary,
  type MediaPerson,
  type MediaSummaryRow,
} from './media-model.js'

export type {
  MediaBrowseLetter,
  MediaBrowseSection,
  MediaBrowseSort,
  MediaBrowseSortBy,
  MediaEpisodeHit,
  MediaPersonHit,
  MediaWatchState,
}

/** The hub's facets; `ages` is empty from a hub that does not count them. */
export type MediaBrowseFacets = Required<HubFacets>

export const WATCH_STATES = [
  'unwatched',
  'inProgress',
  'watched',
] as const satisfies readonly MediaWatchState[]
export const SORTS = [
  'title',
  'added',
  'year',
  'watched',
] as const satisfies readonly MediaBrowseSortBy[]
export type SortDirection = MediaBrowseSort['direction']

/** How many titles one page asks for; the hub bounds it anyway. */
export const BROWSE_PAGE_SIZE = 60
/** How many hits of each group the search asks for first. */
export const SEARCH_GROUP_SIZE = 12
/** How many it asks for once a group is opened whole: the most the hub answers. */
export const SEARCH_ALL_SIZE = 60
/** The longest text the search asks about: what the hub accepts. */
export const SEARCH_QUERY_MAX = 200
/** The rail's entry for titles that sort before the alphabet (digits, signs) and the one for those after it. */
export const LETTER_BEFORE = '#'
export const LETTER_AFTER = '…'

/** Where a list starts when a letter was picked. */
export interface BrowseStart {
  readonly letter: string
  readonly cursor: string
}

/** What a person chose in one section: the order and the filters. */
export interface BrowseChoice {
  readonly sort: MediaBrowseSort
  readonly states: readonly MediaWatchState[]
  readonly genres: readonly string[]
  readonly decades: readonly number[]
  readonly ages: readonly MediaAgeStep[]
}

export const DEFAULT_CHOICE: BrowseChoice = {
  sort: { by: 'title', direction: 'asc' },
  states: [],
  genres: [],
  decades: [],
  ages: [],
}

/** The direction a sort starts in: a title from A, everything else from the most recent. */
export function defaultDirection(by: MediaBrowseSortBy): SortDirection {
  return by === 'title' ? 'asc' : 'desc'
}

export function filterCount(choice: BrowseChoice): number {
  return choice.states.length + choice.genres.length + choice.decades.length + choice.ages.length
}

export function withoutFilters(choice: BrowseChoice): BrowseChoice {
  return { sort: choice.sort, states: [], genres: [], decades: [], ages: [] }
}

/** `value` added to the list, or taken out of it when it is there. */
export function toggled<T>(list: readonly T[], value: T): readonly T[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value]
}

type Wire = Readonly<Record<string, unknown>>

function isWire(value: unknown): value is Wire {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function isState(value: unknown): value is MediaWatchState {
  return WATCH_STATES.some((state) => state === value)
}
function isSortBy(value: unknown): value is MediaBrowseSortBy {
  return SORTS.some((sort) => sort === value)
}
function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}
function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

export function serializeChoice(choice: BrowseChoice): string {
  return JSON.stringify({
    sort: { by: choice.sort.by, direction: choice.sort.direction },
    states: [...choice.states].sort(),
    genres: [...choice.genres].sort(),
    decades: [...choice.decades].sort((a, b) => a - b),
    ages: [...choice.ages].sort((a, b) => a - b),
  })
}

/** A stored choice; anything unreadable, in whole or in part, falls back to the default for that part. */
export function parseChoice(raw: string | null): BrowseChoice {
  if (raw === null) return DEFAULT_CHOICE
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return DEFAULT_CHOICE
  }
  if (!isWire(parsed)) return DEFAULT_CHOICE
  const sort = isWire(parsed.sort) ? parsed.sort : {}
  const by = isSortBy(sort.by) ? sort.by : DEFAULT_CHOICE.sort.by
  const direction =
    sort.direction === 'asc' || sort.direction === 'desc' ? sort.direction : defaultDirection(by)
  return {
    sort: { by, direction },
    states: list(parsed.states).filter(isState),
    genres: list(parsed.genres).filter(
      (genre): genre is string => typeof genre === 'string' && genre.length > 0,
    ),
    decades: list(parsed.decades).filter(
      (decade): decade is number => typeof decade === 'number' && Number.isInteger(decade),
    ),
    ages: list(parsed.ages).filter(isAgeStep),
  }
}

/** The shelf of the home whose full list this is: the hub cuts it with the shelf's own rule. */
export type BrowseShelf = 'continue' | 'recent'

/** What narrows a browse without being a choice of the person. A hub that knows neither ignores both. */
export interface BrowseScope {
  readonly shelf?: BrowseShelf
  /** Leave out the titles that have no file to play. */
  readonly playable?: boolean
}

export interface BrowseAsk {
  readonly section: MediaBrowseSection
  readonly choice: BrowseChoice
  readonly personId: number | null
  readonly cursor: string | null
  readonly scope?: BrowseScope
  /** How many titles to ask for; a list's page unless said. */
  readonly limit?: number
}

/** The input of `mediaLibrary.browse`: only what was chosen is sent. */
export function browseInput(ask: BrowseAsk): Record<string, unknown> {
  const { choice } = ask
  const filters = {
    ...(choice.states.length > 0 ? { states: choice.states } : {}),
    ...(choice.genres.length > 0 ? { genres: choice.genres } : {}),
    ...(choice.decades.length > 0 ? { decades: choice.decades } : {}),
    ...(choice.ages.length > 0 ? { ages: choice.ages } : {}),
    ...(ask.personId !== null ? { personId: ask.personId } : {}),
  }
  return {
    section: ask.section,
    ...ask.scope,
    limit: ask.limit ?? BROWSE_PAGE_SIZE,
    sort: { by: choice.sort.by, direction: choice.sort.direction },
    ...(Object.keys(filters).length > 0 ? { filters } : {}),
    ...(ask.cursor !== null ? { cursor: ask.cursor } : {}),
  }
}

export interface BrowsePage {
  readonly items: readonly MediaItemSummary[]
  readonly nextCursor: string | null
  /** How many titles pass the filters. */
  readonly total: number
  /** How many titles the section holds for this person, filters aside. */
  readonly sectionTotal: number
  readonly facets: MediaBrowseFacets
  readonly letters: readonly MediaBrowseLetter[]
  readonly person: MediaPerson | null
  /** The hub has no browse method: the whole list arrived at once, with nothing to filter by. */
  readonly legacy: boolean
}

const NO_FACETS: MediaBrowseFacets = { states: [], genres: [], decades: [], ages: [] }

function summaries(value: unknown): readonly MediaSummaryRow[] {
  return list(value).flatMap((row) => parseSummary(row) ?? [])
}

function parseFacets(raw: unknown): MediaBrowseFacets {
  if (!isWire(raw)) return NO_FACETS
  return {
    states: list(raw.states).flatMap((entry) => {
      if (!isWire(entry) || !isState(entry.value)) return []
      const n = count(entry.count)
      return n === null ? [] : [{ value: entry.value, count: n }]
    }),
    genres: list(raw.genres).flatMap((entry) => {
      if (!isWire(entry) || typeof entry.value !== 'string') return []
      const n = count(entry.count)
      return n === null ? [] : [{ value: entry.value, count: n }]
    }),
    decades: list(raw.decades).flatMap((entry) => {
      if (!isWire(entry) || typeof entry.value !== 'number') return []
      const n = count(entry.count)
      return n === null ? [] : [{ value: entry.value, count: n }]
    }),
    ages: list(raw.ages).flatMap((entry) => {
      if (!isWire(entry) || !isAgeStep(entry.value)) return []
      const n = count(entry.count)
      return n === null ? [] : [{ value: entry.value, count: n }]
    }),
  }
}

function parsePersonRef(raw: unknown): MediaPerson | null {
  if (!isWire(raw) || typeof raw.id !== 'number' || typeof raw.name !== 'string') return null
  return {
    id: raw.id,
    name: raw.name,
    photoPath: typeof raw.photoPath === 'string' ? raw.photoPath : null,
  }
}

/** One page of `mediaLibrary.browse`; `null` when the answer cannot be read (an error, not an empty list). */
export function parseBrowsePage(raw: unknown): BrowsePage | null {
  if (!isWire(raw) || !Array.isArray(raw.items)) return null
  const total = count(raw.total)
  const sectionTotal = count(raw.sectionTotal)
  if (total === null || sectionTotal === null) return null
  return {
    items: summaries(raw.items),
    nextCursor: typeof raw.nextCursor === 'string' ? raw.nextCursor : null,
    total,
    sectionTotal,
    facets: parseFacets(raw.facets),
    letters: list(raw.letters).flatMap((entry) =>
      isWire(entry) && typeof entry.letter === 'string' && typeof entry.cursor === 'string'
        ? [{ letter: entry.letter, cursor: entry.cursor }]
        : [],
    ),
    person: parsePersonRef(raw.person),
    legacy: false,
  }
}

/** The whole list of an older hub, shaped as one last page. */
export function legacyPage(items: readonly MediaItemSummary[]): BrowsePage {
  return {
    items,
    nextCursor: null,
    total: items.length,
    sectionTotal: items.length,
    facets: NO_FACETS,
    letters: [],
    person: null,
    legacy: true,
  }
}

export interface SearchGroup<T> {
  readonly items: readonly T[]
  /** Every hit of the group, shown or not. */
  readonly total: number
}

export interface SearchResults {
  readonly titles: SearchGroup<MediaItemSummary>
  readonly people: SearchGroup<MediaPersonHit>
  readonly episodes: SearchGroup<MediaEpisodeHit>
}

function group<T>(raw: unknown, parse: (row: unknown) => T | null): SearchGroup<T> | null {
  if (!isWire(raw) || !Array.isArray(raw.items)) return null
  const items = raw.items.flatMap((row) => parse(row) ?? [])
  return { items, total: Math.max(count(raw.total) ?? 0, items.length) }
}

function parsePersonHit(raw: unknown): MediaPersonHit | null {
  const person = parsePersonRef(raw)
  if (person === null || !isWire(raw)) return null
  const titleCount = count(raw.titleCount)
  return titleCount === null || titleCount === 0 ? null : { ...person, titleCount }
}

function parseEpisodeHit(raw: unknown): MediaEpisodeHit | null {
  const summary = parseSummary(raw)
  if (summary === null || !isWire(raw)) return null
  return { ...summary, seriesTitle: typeof raw.seriesTitle === 'string' ? raw.seriesTitle : null }
}

/** The answer of `mediaLibrary.searchLibrary`; `null` when it cannot be read. */
export function parseSearchResults(raw: unknown): SearchResults | null {
  if (!isWire(raw)) return null
  const titles = group(raw.titles, parseSummary)
  const people = group(raw.people, parsePersonHit)
  const episodes = group(raw.episodes, parseEpisodeHit)
  if (titles === null || people === null || episodes === null) return null
  return { titles, people, episodes }
}

/** The title hits of an older hub: no people, no episodes. */
export function legacyResults(items: readonly MediaItemSummary[]): SearchResults {
  return {
    titles: { items, total: items.length },
    people: { items: [], total: 0 },
    episodes: { items: [], total: 0 },
  }
}

export function resultCount(results: SearchResults): number {
  return results.titles.total + results.people.total + results.episodes.total
}

/** A decade as its years: `2010 – 2019`. */
export function decadeLabel(decade: number): string {
  return `${decade} – ${decade + 9}`
}

const MISSING_METHOD = [/No procedure found/, /method '[^']+' not found on provider/] as const

/**
 * "The hub has no such method", by the two answers that say exactly that: the router that does not
 * know the path, and the addon that does not implement it. Anything else — a deadline, a refusal,
 * a title or a person that is not there — is a call that failed, and never an older hub.
 */
export function isMissingMethod(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const message: unknown = Reflect.get(error, 'message')
  return typeof message === 'string' && MISSING_METHOD.some((shape) => shape.test(message))
}

/** `pages` with the progress of one title replaced, and every other page and title as it was. */
export function withProgress(
  pages: readonly BrowsePage[],
  itemId: string,
  progress: MediaItemSummary['progress'],
): readonly BrowsePage[] {
  return pages.map((page) =>
    page.items.some((item) => item.id === itemId)
      ? {
          ...page,
          items: page.items.map((item) => (item.id === itemId ? { ...item, progress } : item)),
        }
      : page,
  )
}

/** Every title of the pages read so far, once each: a title that moved between two reads is not drawn twice. */
export function mergedItems(pages: readonly BrowsePage[]): readonly MediaItemSummary[] {
  const seen = new Set<string>()
  const out: MediaItemSummary[] = []
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      out.push(item)
    }
  }
  return out
}
