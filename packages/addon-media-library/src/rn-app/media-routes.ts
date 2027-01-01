/**
 * media-routes — where the media app's screens live, pure.
 *
 * A screen has a path (the host's `initialPath` and the in-app links speak
 * paths) and a route (what the plugin's own stack navigates by). Home, Series,
 * Movies, Videos and Catalogue are one `Browse` route whose sections the kit's `AppSections` switches;
 * a series page, an album page, a movie page and the player are full screens above it.
 */
import type { TitleKind } from './media-catalogue.js'
import { isSettingsPageId, type SettingsPageId } from './media-settings-model.js'
import type { MediaItemKind } from '@dominevo/types'
import { parseSeasonParam } from './media-series.js'

export type MediaSection = 'home' | 'series' | 'movies' | 'videos' | 'catalogue'

export interface MediaSectionSpec {
  readonly id: MediaSection
  readonly path: string
  /** Full i18n key of the label (a literal, so a catalog census reads it). */
  readonly labelKey: string
  /** A glyph of the viewer's icon catalog (the section bar draws it). */
  readonly icon: string
}

export const MEDIA_SECTIONS: readonly MediaSectionSpec[] = [
  { id: 'home', path: '/', labelKey: 'media.nav.home', icon: 'house' },
  { id: 'series', path: '/series', labelKey: 'media.nav.series', icon: 'monitor' },
  { id: 'movies', path: '/movies', labelKey: 'media.nav.movies', icon: 'clapperboard' },
  { id: 'videos', path: '/videos', labelKey: 'media.nav.videos', icon: 'video' },
  {
    id: 'catalogue',
    path: '/catalogue',
    labelKey: 'media.nav.catalogue',
    icon: 'library',
  },
]

/** The sections a viewer has room for: the kit's bar takes four, and five from host API 26 on. */
export function sectionsWithin(max: number | undefined): readonly MediaSectionSpec[] {
  return MEDIA_SECTIONS.slice(0, max ?? 4)
}

export const MEDIA_HOME = '/'
export const MEDIA_SEARCH = '/search'
export const MEDIA_SETTINGS = '/settings'
/** Only the account of the online subtitles: where the player sends who has to fill it in. */
export const MEDIA_SUBTITLE_SETTINGS = '/settings?section=subtitles'
/** How the person's own subtitles look. */
export const MEDIA_SUBTITLE_LOOK = '/settings/subtitle-look'
/** The list of the metadata sources, in the order they answer. */
export const MEDIA_SETTINGS_SOURCES = '/settings/sources'

export interface BrowseParams {
  readonly section: MediaSection
}
export interface SeriesParams {
  readonly id: string
  /** The season to open on (0 is Specials); `null` means "choose the usual one". */
  readonly season: number | null
  /** The episode item id to scroll into view once the season has loaded; absent means none. */
  readonly episode?: string
}
export interface ItemParams {
  readonly id: string
}
export interface PlayParams extends ItemParams {
  /** Where to start, in ms: 0 is "from the beginning", a position is "continue here". Absent = the saved position. */
  readonly at?: number
}
/** A person of the cast or crew: `id` is the number the hub knows them by. */
export interface PersonParams {
  readonly id: number
}
/** A title the household follows: what it is and its TMDB number, which outlive the follow itself. */
export interface FollowedParams {
  readonly kind: TitleKind
  readonly tmdbId: number
}
/** A TMDB collection, by its number there. */
export interface CollectionParams {
  readonly collectionId: number
}
/** The shelves of the home that have a full list behind them. */
export const MEDIA_LISTS = [
  'my-list',
  'continue',
  'recent',
  'unwatched-movies',
  'comedies',
  'series-to-finish',
] as const
export type MediaListId = (typeof MEDIA_LISTS)[number]
export interface MediaListParams {
  readonly id: MediaListId
  /** With `comedies`: the genre as the library spells it (the hub names genres in its language). */
  readonly genre?: string
}
export type NoParams = Readonly<Record<string, never>>
export interface SettingsParams {
  /** One section of the library's form on a page of its own; without it, every tab. */
  readonly section?: 'subtitles'
}

/** One page of the library's settings (administrators). */
export interface SettingsPageParams {
  readonly page: SettingsPageId
}
export interface SettingsSourceParams {
  /** The metadata source, as the stored list names it. */
  readonly source: string
}

export interface SeasonFilesParams {
  readonly id: string
  /** `null`: the files that name no season. */
  readonly season: number | null
}
/** What the preview of a title's new folder is about. */
export interface FolderPreviewParams {
  readonly id: string
  /** `move` the files there, or `use` a folder that already has them. */
  readonly mode: FolderMode
  /** The library folder's id, as `listMoveTargets` names it. */
  readonly to: string
  readonly name: string
}
export type FolderMode = 'move' | 'use'
export type MediaRoute =
  | { readonly name: 'Browse'; readonly params: BrowseParams }
  | { readonly name: 'Series'; readonly params: SeriesParams }
  | { readonly name: 'Movie'; readonly params: ItemParams }
  | { readonly name: 'Album'; readonly params: ItemParams }
  | { readonly name: 'Play'; readonly params: PlayParams }
  | { readonly name: 'Cast'; readonly params: ItemParams }
  | { readonly name: 'List'; readonly params: MediaListParams }
  | { readonly name: 'Person'; readonly params: PersonParams }
  | { readonly name: 'Followed'; readonly params: FollowedParams }
  | { readonly name: 'Collection'; readonly params: CollectionParams }
  | { readonly name: 'Files'; readonly params: ItemParams }
  | { readonly name: 'SeasonFiles'; readonly params: SeasonFilesParams }
  | { readonly name: 'FileHistory'; readonly params: ItemParams }
  | { readonly name: 'Folder'; readonly params: ItemParams }
  | { readonly name: 'FolderPreview'; readonly params: FolderPreviewParams }
  | { readonly name: 'Bin'; readonly params: NoParams }
  | { readonly name: 'Search'; readonly params: NoParams }
  | { readonly name: 'Settings'; readonly params: SettingsParams }
  | { readonly name: 'SubtitleLook'; readonly params: NoParams }
  | { readonly name: 'SettingsPage'; readonly params: SettingsPageParams }
  | { readonly name: 'SettingsSources'; readonly params: NoParams }
  | { readonly name: 'SettingsSource'; readonly params: SettingsSourceParams }

/** The section a path belongs to; Home for the root and anything unknown. */
export function activeMediaSection(path: string): MediaSection {
  if (path === '/series' || path.startsWith('/series/')) return 'series'
  if (path === '/movies' || path.startsWith('/movies/') || path.startsWith('/movie/'))
    return 'movies'
  if (path === '/videos' || path.startsWith('/videos/') || path.startsWith('/album/'))
    return 'videos'
  if (path === '/catalogue' || path.startsWith('/catalogue/')) return 'catalogue'
  return 'home'
}

/** A title's files and folder (administrators). */
export function filesPath(itemId: string): string {
  return `/files/${encodeURIComponent(itemId)}`
}

export function seasonFilesPath(itemId: string, seasonNumber: number | null): string {
  return `${filesPath(itemId)}/season/${seasonNumber ?? 'none'}`
}

export function fileHistoryPath(itemId: string): string {
  return `${filesPath(itemId)}/history`
}

/** Where a title is kept, and the move of it (administrators). */
export function folderPath(itemId: string): string {
  return `${filesPath(itemId)}/folder`
}

export function folderPreviewPath({ id, mode, to, name }: FolderPreviewParams): string {
  const target = `mode=${mode}&to=${encodeURIComponent(to)}&name=${encodeURIComponent(name)}`
  return `${folderPath(id)}/preview?${target}`
}

export const MEDIA_BIN = '/bin'

export function settingsPagePath(page: SettingsPageId): string {
  return `/settings/${page}`
}

export function settingsSourcePath(source: string): string {
  return `${MEDIA_SETTINGS_SOURCES}/${encodeURIComponent(source)}`
}

function parseSettingsPath(clean: string): MediaRoute | null {
  if (clean === MEDIA_SUBTITLE_LOOK) return { name: 'SubtitleLook', params: {} }
  if (clean === MEDIA_SETTINGS_SOURCES) return { name: 'SettingsSources', params: {} }
  const source = decodeId(/^\/settings\/sources\/([^/]+)$/.exec(clean)?.[1])
  if (source !== null) return { name: 'SettingsSource', params: { source } }
  const page = /^\/settings\/([a-z]+)$/.exec(clean)?.[1]
  return page !== undefined && isSettingsPageId(page)
    ? { name: 'SettingsPage', params: { page } }
    : null
}

export function seriesPath(
  seriesId: string,
  seasonNumber?: number | null,
  episodeId?: string | null,
): string {
  const base = `/series/${encodeURIComponent(seriesId)}`
  const query: string[] = []
  if (seasonNumber !== undefined && seasonNumber !== null) query.push(`season=${seasonNumber}`)
  if (episodeId !== undefined && episodeId !== null && episodeId !== '') {
    query.push(`episode=${encodeURIComponent(episodeId)}`)
  }
  return query.length === 0 ? base : `${base}?${query.join('&')}`
}

export function moviePath(movieId: string): string {
  return `/movie/${encodeURIComponent(movieId)}`
}

export function albumPath(albumId: string): string {
  return `/album/${encodeURIComponent(albumId)}`
}

/** The player on an item; `atMs` starts it there instead of at the saved position. */
export function playPath(itemId: string, atMs?: number): string {
  const base = `/play/${encodeURIComponent(itemId)}`
  return atMs === undefined ? base : `${base}?at=${Math.max(0, Math.round(atMs))}`
}

/** The remote of a playback on a TV (`id` is the playback's, not the title's). */
export function castPath(sessionId: string): string {
  return `/cast/${encodeURIComponent(sessionId)}`
}

/** The titles of a person of the cast or crew. */
export function personPath(personId: number): string {
  return `/person/${personId}`
}

/** The page of a collection of films, followed or not. */
export function collectionPath(collectionId: number): string {
  return `/catalogue/collection/${collectionId}`
}

/** The page of a followed title. */
export function followedPath(kind: TitleKind, tmdbId: number): string {
  return `/catalogue/${kind}/${tmdbId}`
}

/** The full list behind a shelf of the home. */
export function listPath({ id, genre }: MediaListParams): string {
  return genre === undefined ? `/list/${id}` : `/list/${id}?genre=${encodeURIComponent(genre)}`
}

function parseList(id: string | undefined, query: string): MediaRoute | null {
  const known = MEDIA_LISTS.find((entry) => entry === id)
  if (known === undefined) return null
  if (known !== 'comedies') return { name: 'List', params: { id: known } }
  const genre = decodeId(/(?:^|&)genre=([^&]*)(?:&|$)/.exec(query)?.[1])
  return genre === null ? null : { name: 'List', params: { id: known, genre } }
}

function parsePreview(id: string, query: string): MediaRoute | null {
  const read = (key: string): string | null =>
    decodeId(new RegExp(`(?:^|&)${key}=([^&]*)(?:&|$)`).exec(query)?.[1])
  const mode = read('mode')
  const to = read('to')
  const name = read('name')
  if ((mode !== 'move' && mode !== 'use') || to === null || name === null) return null
  return { name: 'FolderPreview', params: { id, mode, to, name } }
}

function parseFiles(
  raw: string | undefined,
  page: string | undefined,
  season: string | undefined,
  query: string,
): MediaRoute | null {
  const id = decodeId(raw)
  if (id === null) return null
  if (page === 'history') return { name: 'FileHistory', params: { id } }
  if (page === 'folder') return { name: 'Folder', params: { id } }
  if (page === 'folder/preview') return parsePreview(id, query)
  if (season === undefined) return { name: 'Files', params: { id } }
  return {
    name: 'SeasonFiles',
    params: { id, season: season === 'none' ? null : Number(season) },
  }
}

function parseStartAt(query: string): number | null {
  const raw = /(?:^|&)at=(\d+)(?:&|$)/.exec(query)?.[1]
  return raw === undefined ? null : Number(raw)
}

export type MediaItemRef = {
  readonly id: string
  readonly kind: MediaItemKind
}

/** Where a tapped item goes: an episode plays; a series, an album and a movie (or a loose video) open their page. */
export function itemPath(item: MediaItemRef): string {
  if (item.kind === 'series') return seriesPath(item.id)
  if (item.kind === 'album') return albumPath(item.id)
  if (item.kind === 'movie' || item.kind === 'video') return moviePath(item.id)
  return playPath(item.id)
}

/**
 * Where a tapped Continue / shelf card opens: an episode opens its series on the
 * episode's season, a series and a movie open their page. Never plays directly
 * (the cover's play button does).
 */
export function openPath(
  item: MediaItemRef & {
    readonly seriesId?: string | null
    readonly seasonNumber?: number | null
  },
): string {
  if (item.kind === 'episode' && item.seriesId !== null && item.seriesId !== undefined) {
    return seriesPath(item.seriesId, item.seasonNumber)
  }
  return itemPath(item)
}

function decodeId(raw: string | undefined): string | null {
  if (raw === undefined || raw === '') return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

/**
 * The path a link opens on. A notification opens the app with the target it carries
 * (`/?target=item:<id>`), and the letter inside the id says whether that is a series, an album or a
 * movie; an episode opens as the player would. `folder:<id>` opens that title's Folder page.
 * Anything else is a path already.
 */
export function landingPath(path: string): string {
  const target = decodeId(/[?&]target=([^&]*)/.exec(path)?.[1])
  const folder = /^folder:([a-z-]+:[sm]:[A-Za-z0-9]+)$/.exec(target ?? '')?.[1]
  if (folder !== undefined) return folderPath(folder)
  const found = /^item:([a-z-]+:([smeav]):[A-Za-z0-9]+)$/.exec(target ?? '')
  const [, id, letter] = found ?? []
  if (id === undefined) return path
  if (letter === 's') return seriesPath(id)
  if (letter === 'a') return albumPath(id)
  return letter === 'e' ? playPath(id) : moviePath(id)
}

/** The route a path names; `null` for a path the app does not know (the host then opens Home). */
export function parseMediaPath(path: string): MediaRoute | null {
  const [pathname = '', query = ''] = path.split('?')
  const clean = pathname.replace(/\/+$/, '')
  if (clean === '') return { name: 'Browse', params: { section: 'home' } }
  if (clean === '/series') return { name: 'Browse', params: { section: 'series' } }
  if (clean === '/movies') return { name: 'Browse', params: { section: 'movies' } }
  if (clean === '/videos') return { name: 'Browse', params: { section: 'videos' } }
  if (clean === '/catalogue') return { name: 'Browse', params: { section: 'catalogue' } }
  if (clean === MEDIA_BIN) return { name: 'Bin', params: {} }
  const files =
    /^\/files\/([^/]+)(?:\/(history|folder(?:\/preview)?)|\/season\/(\d{1,4}|none))?$/.exec(clean)
  if (files !== null) return parseFiles(files[1], files[2], files[3], query)
  if (clean === '/search') return { name: 'Search', params: {} }
  if (clean.startsWith('/settings/')) return parseSettingsPath(clean)
  if (clean === '/settings') {
    const subtitles = /(?:^|&)section=subtitles(?:&|$)/.test(query)
    return { name: 'Settings', params: subtitles ? { section: 'subtitles' } : {} }
  }
  const person = /^\/person\/(\d{1,15})$/.exec(clean)
  if (person !== null) return { name: 'Person', params: { id: Number(person[1]) } }
  const collection = /^\/catalogue\/collection\/(\d{1,15})$/.exec(clean)
  if (collection !== null)
    return { name: 'Collection', params: { collectionId: Number(collection[1]) } }
  const followed = /^\/catalogue\/(series|movie)\/(\d{1,15})$/.exec(clean)
  if (followed !== null)
    return {
      name: 'Followed',
      params: {
        kind: followed[1] === 'series' ? 'series' : 'movie',
        tmdbId: Number(followed[2]),
      },
    }
  const listed = /^\/list\/([^/]+)$/.exec(clean)
  if (listed !== null) return parseList(listed[1], query)
  const m = /^\/(series|movie|album|play|cast)\/([^/]+)$/.exec(clean)
  if (m === null) return null
  const id = decodeId(m[2])
  if (id === null) return null
  if (m[1] === 'movie') return { name: 'Movie', params: { id } }
  if (m[1] === 'album') return { name: 'Album', params: { id } }
  if (m[1] === 'cast') return { name: 'Cast', params: { id } }
  if (m[1] === 'play') {
    const at = parseStartAt(query)
    return { name: 'Play', params: at === null ? { id } : { id, at } }
  }
  const season = /(?:^|&)season=([^&]*)(?:&|$)/.exec(query)
  const episode = decodeId(/(?:^|&)episode=([^&]*)(?:&|$)/.exec(query)?.[1])
  return {
    name: 'Series',
    params: {
      id,
      season: parseSeasonParam(season?.[1]),
      ...(episode === null ? {} : { episode }),
    },
  }
}

export interface MediaStackState {
  readonly index: number
  readonly routes: readonly {
    readonly name: MediaRoute['name']
    readonly params: MediaRoute['params']
  }[]
}

const HOME_ROUTE: MediaStackState['routes'][number] = {
  name: 'Browse',
  params: { section: 'home' },
}

/** The section a link asks for; a link to anything else opens over Home. */
export function openingSection(path: string): MediaSection {
  const target = parseMediaPath(path)
  return target?.name === 'Browse' ? target.params.section : 'home'
}

/** The section a title opened by a link belongs to; `null` for a link to anything else. */
export function linkedSection(path: string): MediaSection | null {
  const name = parseMediaPath(path)?.name
  return name === 'Series' ||
    name === 'Movie' ||
    name === 'Album' ||
    name === 'Followed' ||
    name === 'Collection'
    ? activeMediaSection(path)
    : null
}

/** The stack a deep link opens on: Home underneath a screen, so Back from a deep link lands on Home. */
export function initialStateFor(path: string): MediaStackState {
  const target = parseMediaPath(path)
  if (target === null || (target.name === 'Browse' && target.params.section === 'home')) {
    return { index: 0, routes: [HOME_ROUTE] }
  }
  if (target.name === 'Browse') return { index: 0, routes: [target] }
  return { index: 1, routes: [HOME_ROUTE, target] }
}
