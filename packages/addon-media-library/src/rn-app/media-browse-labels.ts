/**
 * media-browse-labels — the catalog keys of the list controls, as literals (the catalog census
 * reads them) and the few lines built from more than one of them.
 */
import {
  LETTER_AFTER,
  LETTER_BEFORE,
  type BrowseChoice,
  type MediaBrowseSection,
  type MediaBrowseSort,
  type MediaBrowseSortBy,
  type MediaWatchState,
} from './media-browse.js'
import { ageLabel } from './media-age.js'
import type { Translate } from './i18n/index.js'

export const STATE_KEY: Readonly<Record<MediaWatchState, string>> = {
  unwatched: 'media.browse.state.unwatched',
  inProgress: 'media.browse.state.inProgress',
  watched: 'media.browse.state.watched',
}

export const SORT_KEY: Readonly<Record<MediaBrowseSortBy, string>> = {
  title: 'media.browse.sort.by.title',
  added: 'media.browse.sort.by.added',
  year: 'media.browse.sort.by.year',
  watched: 'media.browse.sort.by.watched',
}

interface CountKeys {
  readonly one: string
  readonly other: string
}

const COUNT_KEY: Readonly<Record<MediaBrowseSection, CountKeys>> = {
  series: { one: 'media.browse.count.series.one', other: 'media.browse.count.series.other' },
  movies: { one: 'media.browse.count.movies.one', other: 'media.browse.count.movies.other' },
  videos: { one: 'media.browse.count.videos.one', other: 'media.browse.count.videos.other' },
  titles: { one: 'media.browse.count.titles.one', other: 'media.browse.count.titles.other' },
}
const COUNT_OF_KEY: Readonly<Record<MediaBrowseSection, string>> = {
  series: 'media.browse.countOf.series',
  movies: 'media.browse.countOf.movies',
  videos: 'media.browse.countOf.videos',
  titles: 'media.browse.countOf.titles',
}
const SHOW_KEY: Readonly<Record<MediaBrowseSection, CountKeys>> = {
  series: { one: 'media.browse.show.series.one', other: 'media.browse.show.series.other' },
  movies: { one: 'media.browse.show.movies.one', other: 'media.browse.show.movies.other' },
  videos: { one: 'media.browse.show.videos.one', other: 'media.browse.show.videos.other' },
  titles: { one: 'media.browse.show.titles.one', other: 'media.browse.show.titles.other' },
}

function counted(t: Translate, keys: CountKeys, count: number): string {
  return count === 1 ? t(keys.one) : t(keys.other, { count })
}

/** "128 movies", or "86 of 128 movies" under a filter. */
export function countLine(
  t: Translate,
  section: MediaBrowseSection,
  total: number,
  sectionTotal: number,
): string {
  if (total === sectionTotal) return counted(t, COUNT_KEY[section], total)
  return t(COUNT_OF_KEY[section], { shown: total, total: sectionTotal })
}

/** The button that closes a filter sheet: "Show 31 movies". */
export function showLine(t: Translate, section: MediaBrowseSection, total: number): string {
  return counted(t, SHOW_KEY[section], total)
}

/** The two directions of a sort, named for what it orders: letters for a title, time for the rest. */
export function directionLabel(t: Translate, sort: MediaBrowseSort): string {
  if (sort.by === 'title') {
    return sort.direction === 'asc'
      ? t('media.browse.sort.dir.title.asc')
      : t('media.browse.sort.dir.title.desc')
  }
  return sort.direction === 'asc'
    ? t('media.browse.sort.dir.time.asc')
    : t('media.browse.sort.dir.time.desc')
}

/** The order in a few words, for the control that opens the sort sheet: "Title, from A". */
export function sortLine(t: Translate, sort: MediaBrowseSort): string {
  const short =
    sort.by === 'title'
      ? sort.direction === 'asc'
        ? t('media.browse.sort.short.title.asc')
        : t('media.browse.sort.short.title.desc')
      : sort.direction === 'asc'
        ? t('media.browse.sort.short.time.asc')
        : t('media.browse.sort.short.time.desc')
  return `${t(SORT_KEY[sort.by])}, ${short}`
}

/** A filter that is on, as the person reads it. */
export interface ActiveFilter {
  readonly id: string
  readonly label: string
}

export const STATE_ID = 'state:'
export const GENRE_ID = 'genre:'
export const DECADE_ID = 'decade:'
export const AGE_ID = 'age:'

export function activeFilters(t: Translate, choice: BrowseChoice): readonly ActiveFilter[] {
  return [
    ...choice.states.map((state) => ({ id: `${STATE_ID}${state}`, label: t(STATE_KEY[state]) })),
    ...choice.genres.map((genre) => ({ id: `${GENRE_ID}${genre}`, label: genre })),
    ...choice.decades.map((decade) => ({
      id: `${DECADE_ID}${decade}`,
      label: `${decade} – ${decade + 9}`,
    })),
    ...choice.ages.map((age) => ({ id: `${AGE_ID}${age}`, label: ageLabel(t, age) })),
  ]
}

/** The choice with the filters named by `keep` only (ids of `activeFilters`). */
export function keepFilters(choice: BrowseChoice, keep: readonly string[]): BrowseChoice {
  return {
    sort: choice.sort,
    states: choice.states.filter((state) => keep.includes(`${STATE_ID}${state}`)),
    genres: choice.genres.filter((genre) => keep.includes(`${GENRE_ID}${genre}`)),
    decades: choice.decades.filter((decade) => keep.includes(`${DECADE_ID}${decade}`)),
    ages: choice.ages.filter((age) => keep.includes(`${AGE_ID}${age}`)),
  }
}

/** What a rail entry is called aloud: a letter, the titles before the alphabet, or those after it. */
export function letterJumpLabel(t: Translate, letter: string): string {
  if (letter === LETTER_BEFORE) return t('media.browse.letterBefore')
  if (letter === LETTER_AFTER) return t('media.browse.letterAfter')
  return t('media.browse.letter', { letter })
}

/** The chip of a list that starts at a letter: "From N", "From 0–9", "Other scripts". */
export function fromLetterLine(t: Translate, letter: string): string {
  if (letter === LETTER_BEFORE) return t('media.browse.from.before')
  if (letter === LETTER_AFTER) return t('media.browse.from.after')
  return t('media.browse.from.letter', { letter })
}
