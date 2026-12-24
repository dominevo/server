/**
 * media-home — the shelves of the home and the full list behind each, pure. Every shelf is cut
 * from the home's own library by the hub's browse, never from what services offer elsewhere.
 */
import {
  DEFAULT_CHOICE,
  type BrowseChoice,
  type BrowseScope,
  type MediaBrowseFacets,
  type MediaBrowseSection,
} from './media-browse.js'
import { type MediaListId, type MediaListParams } from './media-routes.js'
import type { MediaContinueEntry, MediaItemSummary, MediaRecentEntry } from './media-model.js'

/** The names a comedy goes by in the languages the library is described in, without accents. */
const COMEDY_NAMES: ReadonlySet<string> = new Set([
  'comedy',
  'commedia',
  'comedie',
  'komodie',
  'comedia',
])

function folded(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

/** The comedy genre as this library spells it, or `null` when no title of it is one. */
export function comedyGenre(genres: MediaBrowseFacets['genres']): string | null {
  return genres.find((entry) => COMEDY_NAMES.has(folded(entry.value)))?.value ?? null
}

/** The full i18n key of a list's title, which is also its shelf's. */
export const LIST_TITLE_KEY: Readonly<Record<MediaListId, string>> = {
  'my-list': 'media.watchlist.home',
  continue: 'media.home.continue',
  recent: 'media.home.recent',
  'unwatched-movies': 'media.home.unwatchedMovies',
  comedies: 'media.home.comedies',
  'series-to-finish': 'media.home.seriesToFinish',
}

/** What the browse list is asked for: the section, the order and filters it opens with, and its shelf. */
export interface ListPreset {
  readonly section: MediaBrowseSection
  readonly choice: BrowseChoice
  readonly scope: BrowseScope
}

const ADDED: BrowseChoice['sort'] = { by: 'added', direction: 'desc' }
const WATCHED: BrowseChoice['sort'] = { by: 'watched', direction: 'desc' }
/** A shelf offers what can be played now: a film that is only wanted has no file yet. */
const PLAYABLE: BrowseScope = { playable: true }

/** The browse behind a list; `null` for My list, which is the person's own order and not a filter. */
export function listPreset({ id, genre }: MediaListParams): ListPreset | null {
  switch (id) {
    case 'my-list':
      return null
    case 'continue':
      return {
        section: 'titles',
        choice: { ...DEFAULT_CHOICE, sort: WATCHED, states: ['inProgress'] },
        scope: { shelf: 'continue' },
      }
    case 'recent':
      return {
        section: 'titles',
        choice: { ...DEFAULT_CHOICE, sort: ADDED },
        scope: { shelf: 'recent' },
      }
    case 'unwatched-movies':
      return {
        section: 'movies',
        choice: { ...DEFAULT_CHOICE, sort: ADDED, states: ['unwatched'] },
        scope: PLAYABLE,
      }
    case 'comedies':
      return {
        section: 'movies',
        choice: {
          ...DEFAULT_CHOICE,
          sort: ADDED,
          states: ['unwatched'],
          genres: genre === undefined ? [] : [genre],
        },
        scope: PLAYABLE,
      }
    case 'series-to-finish':
      return {
        section: 'series',
        choice: { ...DEFAULT_CHOICE, sort: WATCHED, states: ['inProgress'] },
        scope: PLAYABLE,
      }
  }
}

/**
 * Whether the person has watched this title. A film says it by its own progress, which a mark
 * updates in place; a series by the state the hub counts from its episodes. A row that says
 * neither is not marked: not known is not "not watched", and it is not "watched" either.
 */
export function isWatched(item: MediaItemSummary): boolean {
  return item.kind === 'series' || item.kind === 'album'
    ? item.watchState === 'watched'
    : item.progress?.watched === true
}

/** The sizes of the home's tiles: a computer is looked at from further away than a phone. */
export interface HomeTiles {
  readonly wide: { readonly width: number; readonly height: number }
  readonly poster: { readonly width: number; readonly height: number }
}
export const PHONE_TILES: HomeTiles = {
  wide: { width: 240, height: 135 },
  poster: { width: 110, height: 165 },
}
export const COMPUTER_TILES: HomeTiles = {
  wide: { width: 262, height: 147 },
  poster: { width: 149, height: 224 },
}

/** The title at the top of a computer's home. */
export interface HomeHero {
  readonly reason: 'watching' | 'latest'
  /** The film, or the series an episode is of: its picture, its name and its page. */
  readonly titleId: string
  /** What the main button plays; `null` when the title's own page has to say (a series, an album). */
  readonly play: MediaItemSummary | null
  /** The person is part way through `play`. */
  readonly begun: boolean
  /** The row the choice was made from: it names the title before its own answer arrives. */
  readonly item: MediaItemSummary
}

/** What is being watched, else what was added last; `null` when the library offers neither. */
export function homeHero(
  continues: readonly MediaContinueEntry[],
  recents: readonly MediaRecentEntry[],
): HomeHero | null {
  const entry = continues[0]
  if (entry !== undefined) {
    const { item } = entry
    return {
      reason: 'watching',
      titleId: item.seriesId ?? item.id,
      play: item.playable ? item : null,
      begun: !entry.upNext,
      item,
    }
  }
  const latest = recents[0]
  if (latest === undefined) return null
  const container = latest.kind === 'series' || latest.kind === 'album'
  return {
    reason: 'latest',
    titleId: latest.kind === 'episode' ? (latest.seriesId ?? latest.id) : latest.id,
    play: container || !latest.playable ? null : latest,
    begun: false,
    item: latest,
  }
}
