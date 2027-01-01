import {
  type ConfigUISchema,
  type ConfigUISchemaWithValues,
  MEDIA_BIN_KEEP_DAYS_DEFAULT,
  MEDIA_BIN_KEEP_DAYS_MAX,
  MediaBinKeepDaysSchema,
} from '@dominevo/types'
import { z } from 'zod'

/** The capability that owns the cluster-scoped settings (D986). */
export const SETTINGS_CAP = 'media-library'

/** An http(s) base URL without credentials, query or trailing slash; `''` is "not configured"; `null` is invalid. */
export function normalizeBaseUrl(raw: string): string | null {
  const text = raw.trim()
  if (text === '') return ''
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '')
    return null
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

const BaseUrlSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeBaseUrl(value)
  if (normalized === null) {
    ctx.addIssue({ code: 'custom', message: 'expected an http(s) URL' })
    return z.NEVER
  }
  return normalized
})

/** The metadata steps, in the order they answer by default: files, the arr app, then online (each needs its key or switch), pictures last. */
export const METADATA_STEPS = [
  'local',
  'arr',
  'tmdb',
  'tvmaze',
  'tvdb',
  'omdb',
  'anilist',
  'fanart',
] as const
export type MetadataStep = (typeof METADATA_STEPS)[number]
export const DEFAULT_METADATA_ORDER: readonly MetadataStep[] = METADATA_STEPS

/** The steps that cannot answer without the installation's own key. */
export const KEYED_STEPS = ['tmdb', 'tvdb', 'omdb', 'fanart'] as const
export type KeyedStep = (typeof KEYED_STEPS)[number]

export function isStep(value: string): value is MetadataStep {
  return METADATA_STEPS.some((step) => step === value)
}

export function isKeyedStep(step: MetadataStep): step is KeyedStep {
  return KEYED_STEPS.some((keyed) => keyed === step)
}

/** What the settings list shows for each step. */
const STEP_NAMES: Readonly<Record<MetadataStep, string>> = {
  local: 'Local files',
  arr: 'Sonarr and Radarr',
  tmdb: 'TMDB',
  tvmaze: 'TVmaze',
  tvdb: 'TheTVDB',
  omdb: 'OMDb',
  anilist: 'AniList',
  fanart: 'Fanart.tv',
}

/** One row of the metadata chain: the row order is the order the steps answer in (D1125). */
export const MetadataProviderRowSchema = z.object({
  /** The step this row is; stable, it addresses the row's secret. */
  id: z.string(),
  /** The step's display name, stamped by the addon for the row title. */
  name: z.string().default(''),
  enabled: z.boolean().default(true),
  /** The installation's own key or token, for a keyed step; unused by the others. */
  apiKey: z.string().meta({ secret: true }).default(''),
})
export type MetadataProviderRow = z.infer<typeof MetadataProviderRowSchema>

/** A row for `step`; AniList needs no account but sends titles out, so it starts off. */
export function providerRow(
  step: MetadataStep,
  patch: Partial<Pick<MetadataProviderRow, 'enabled' | 'apiKey'>> = {},
): MetadataProviderRow {
  return {
    id: step,
    name: STEP_NAMES[step],
    enabled: step !== 'anilist',
    apiKey: '',
    ...patch,
  }
}

/** The list a fresh installation starts from: every step, in the default order. */
export function defaultProviderRows(): MetadataProviderRow[] {
  return DEFAULT_METADATA_ORDER.map((step) => providerRow(step))
}

/** A keyed row answers only with a key; the other steps need none. */
function rowAnswers(row: MetadataProviderRow, step: MetadataStep): boolean {
  return row.enabled && (!isKeyedStep(step) || row.apiKey.trim() !== '')
}

/** The steps that are on, in the list's order; a step with no row is off, an unknown id is ignored, a keyed row without its key is skipped. */
export function resolveMetadataSteps(settings: MediaLibrarySettings): readonly MetadataStep[] {
  const out: MetadataStep[] = []
  for (const row of settings.metadataProviders) {
    const step = row.id.toLowerCase()
    if (isStep(step) && rowAnswers(row, step) && !out.includes(step)) out.push(step)
  }
  return out
}

/** The key of a keyed step, or `''` when the step is not answering. */
function keyOf(settings: MediaLibrarySettings, step: KeyedStep): string {
  if (!resolveMetadataSteps(settings).includes(step)) return ''
  const row = settings.metadataProviders.find((candidate) => candidate.id.toLowerCase() === step)
  return row?.apiKey.trim() ?? ''
}

const PROVIDERS_GUIDE_EN =
  '<p>Each online provider needs a key of your own account; no key ships with Dominevo. Titles and ids of your library are sent to a provider to look them up. A row that needs a key and has none is skipped.</p>' +
  '<ul>' +
  '<li><strong>TMDB</strong>: <a href="https://www.themoviedb.org/signup">themoviedb.org</a>, then Settings, API: request a Developer key (personal use) and copy the <strong>API Read Access Token</strong> (the long one, not the short API Key).</li>' +
  '<li><strong>TheTVDB</strong>: <a href="https://thetvdb.com/">thetvdb.com</a>, then your dashboard: create a v4 API key (free for personal use).</li>' +
  '<li><strong>OMDb</strong>: <a href="https://www.omdbapi.com/apikey.aspx">omdbapi.com/apikey.aspx</a>: the free key allows 1,000 requests a day.</li>' +
  '<li><strong>Fanart.tv</strong>: <a href="https://fanart.tv/">fanart.tv</a>, then your profile: copy the personal API key. It only adds posters and backgrounds.</li>' +
  '</ul>' +
  'Local files, Sonarr and Radarr, TVmaze and AniList need no key.'

export const MediaLibrarySettingsSchema = z.object({
  seriesArrUrl: BaseUrlSchema.default(''),
  seriesArrKey: z.string().default(''),
  /** The source switch, separate from the connection: off keeps the URL and key for an import. */
  seriesArrSourceEnabled: z.boolean().default(true),
  /** Where the series app sees the library, and where this node mounts it. */
  seriesPathFrom: z.string().default(''),
  seriesPathTo: z.string().default(''),
  moviesArrUrl: BaseUrlSchema.default(''),
  moviesArrKey: z.string().default(''),
  moviesArrSourceEnabled: z.boolean().default(true),
  moviesPathFrom: z.string().default(''),
  moviesPathTo: z.string().default(''),
  /** Plain folders walked for files the arr apps do not know, one absolute path per line. */
  folderRoots: z.string().default(''),
  /** Plain folders of arbitrary videos (the Videos section), one absolute path per line; a path in both lists is a videos folder. */
  videoRoots: z.string().default(''),
  rescanMinutes: z.coerce.number().int().min(0).default(60),
  /** Days a file moved to the bin is kept before it is deleted. */
  binKeepDays: MediaBinKeepDaysSchema.default(MEDIA_BIN_KEEP_DAYS_DEFAULT),
  /** Quiet minutes without a new episode of a followed series before one "ready to watch" event names them all. */
  readyGroupWindowMin: z.coerce.number().int().min(1).max(120).default(10),
  /** Scrub thumbnails, generated in the background with ffmpeg and cached under the addon's data dir. */
  trickplay: z.boolean().default(true),
  /** Intro and ending markers per episode, found in the background from the audio a season shares. */
  markers: z.boolean().default(true),
  /** When the backlog of analysis (scrub thumbnails, markers of items already known) may run: hub local time, HH:MM, may wrap midnight. */
  analysisWindowStart: z.string().default('01:00'),
  analysisWindowEnd: z.string().default('07:00'),
  /** Optional hours with no backlog analysis at all (for example the nightly backup); both empty = none. */
  analysisPauseStart: z.string().default(''),
  analysisPauseEnd: z.string().default(''),
  /** The metadata chain, one row per step in the order they answer; the first answer to a field wins (D1125). */
  metadataProviders: z.array(MetadataProviderRowSchema).default(defaultProviderRows),
  /** The Plex import (a one-shot, re-runnable action): the server, a token, and how paths and users line up. */
  plexUrl: BaseUrlSchema.default(''),
  plexToken: z.string().meta({ secret: true }).default(''),
  plexPathFrom: z.string().default(''),
  plexPathTo: z.string().default(''),
  plexUserMap: z.string().default(''),
  /** The operator's own opensubtitles.com account, optional: its daily downloads replace the 5 without login. Both live in the keychain. */
  opensubtitlesUsername: z.string().meta({ secret: true }).default(''),
  opensubtitlesPassword: z.string().meta({ secret: true }).default(''),
  /** The region "where to watch" asks for (ISO 3166-1 alpha-2); empty derives it from the language. */
  streamingRegion: z.string().default(''),
  /** The TMDB watch-provider ids of the services the operator subscribes to, as text. */
  streamingServices: z.array(z.string()).default([]),
})
export type MediaLibrarySettings = z.infer<typeof MediaLibrarySettingsSchema>

export interface ArrSourceSettings {
  readonly baseUrl: string
  readonly apiKey: string
  readonly pathFrom: string
  readonly pathTo: string
}

export interface ResolvedSources {
  readonly series: ArrSourceSettings | null
  readonly movies: ArrSourceSettings | null
  /** URL and key set, enabled or not: what a read-only import of the arr apps needs. */
  readonly seriesConnection?: ArrSourceSettings | null
  readonly moviesConnection?: ArrSourceSettings | null
  readonly folderRoots: readonly string[]
  /** Videos folders (the Videos section); absent means none. */
  readonly videoRoots?: readonly string[]
  /** The metadata steps that are on, in order. Absent means the default order. */
  readonly metadataSteps?: readonly MetadataStep[]
  /** The installation's TMDB token; empty when TMDB is off. */
  readonly tmdbToken?: string
  /** The installation's own keys for the other keyed providers; empty when off. */
  readonly tvdbApiKey?: string
  readonly fanartApiKey?: string
  readonly omdbApiKey?: string
}

function rootLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/**
 * The connection that serves the cover of an arr item already in the catalogue. Reading an existing item's
 * poster is not harvesting, so it ignores the source switch and needs only URL and key.
 */
export function posterArrSource(
  sources: Pick<ResolvedSources, 'seriesConnection' | 'moviesConnection'>,
  sourceId: string,
): ArrSourceSettings | null {
  if (sourceId === 'arr-series') return sources.seriesConnection ?? null
  if (sourceId === 'arr-movies') return sources.moviesConnection ?? null
  return null
}

/** The poster connection straight from the settings: what the image plane asks per request. */
export function posterArrSourceOf(
  settings: MediaLibrarySettings,
  sourceId: string,
): ArrSourceSettings | null {
  return posterArrSource(resolveSources(settings), sourceId)
}

/**
 * A source is ON only when both its URL and key are set AND it is enabled; a half-filled one is off, not
 * guessed. The `*Connection` fields ignore the switch: a read-only import needs the connection, not the source.
 */
/**
 * The folders a NEW movie folder may be made in, best first: the library's own folder roots the scanner
 * walks (not the video roots), then the enabled movie source's path. A disabled source's path is not
 * scanned, so it never qualifies.
 */
export function movieRootsOf(
  sources: Pick<ResolvedSources, 'movies' | 'folderRoots' | 'videoRoots'>,
): string[] {
  const videos = new Set(sources.videoRoots ?? [])
  const arr = sources.movies === null ? '' : sources.movies.pathTo || sources.movies.pathFrom
  return [...sources.folderRoots.filter((root) => !videos.has(root)), arr].filter(
    (root) => root !== '',
  )
}

export function resolveSources(settings: MediaLibrarySettings): ResolvedSources {
  const pick = (
    baseUrl: string,
    apiKey: string,
    pathFrom: string,
    pathTo: string,
  ): ArrSourceSettings | null =>
    baseUrl === '' || apiKey === ''
      ? null
      : { baseUrl, apiKey, pathFrom: pathFrom.trim(), pathTo: pathTo.trim() }
  const seriesConnection = pick(
    settings.seriesArrUrl,
    settings.seriesArrKey,
    settings.seriesPathFrom,
    settings.seriesPathTo,
  )
  const moviesConnection = pick(
    settings.moviesArrUrl,
    settings.moviesArrKey,
    settings.moviesPathFrom,
    settings.moviesPathTo,
  )
  return {
    series: settings.seriesArrSourceEnabled ? seriesConnection : null,
    movies: settings.moviesArrSourceEnabled ? moviesConnection : null,
    seriesConnection,
    moviesConnection,
    folderRoots: rootLines(settings.folderRoots),
    videoRoots: rootLines(settings.videoRoots),
    metadataSteps: resolveMetadataSteps(settings),
    tmdbToken: keyOf(settings, 'tmdb'),
    tvdbApiKey: keyOf(settings, 'tvdb'),
    fanartApiKey: keyOf(settings, 'fanart'),
    omdbApiKey: keyOf(settings, 'omdb'),
  }
}

export interface OpenSubtitlesAccountSettings {
  readonly username: string
  readonly password: string
}

/** The operator's own account counts only when both fields are set; else downloads go without login. */
export function resolveOpenSubtitlesAccount(
  settings: MediaLibrarySettings,
): OpenSubtitlesAccountSettings | null {
  const username = settings.opensubtitlesUsername.trim()
  const password = settings.opensubtitlesPassword
  return username === '' || password === '' ? null : { username, password }
}

export interface PlexImportSettings {
  readonly baseUrl: string
  readonly token: string
  readonly pathFrom: string
  readonly pathTo: string
  readonly userMap: string
}

/** The import is configured only when both the server URL and the token are set. */
export function resolvePlex(settings: MediaLibrarySettings): PlexImportSettings | null {
  if (settings.plexUrl === '' || settings.plexToken === '') return null
  return {
    baseUrl: settings.plexUrl,
    token: settings.plexToken,
    pathFrom: settings.plexPathFrom.trim(),
    pathTo: settings.plexPathTo.trim(),
    userMap: settings.plexUserMap,
  }
}

/** The services offered in the picker: TMDB's own provider ids. Any other id can be typed in. */
export const STREAMING_SERVICE_OPTIONS: readonly {
  readonly value: string
  readonly label: string
}[] = [
  { value: '8', label: 'Netflix' },
  { value: '9', label: 'Amazon Prime Video' },
  { value: '337', label: 'Disney Plus' },
  { value: '350', label: 'Apple TV Plus' },
  { value: '1899', label: 'Max' },
  { value: '531', label: 'Paramount Plus' },
  { value: '15', label: 'Hulu' },
  { value: '386', label: 'Peacock' },
  { value: '283', label: 'Crunchyroll' },
]

export interface StreamingSettings {
  readonly region: string
  readonly services: readonly number[]
}

/** The configured services as TMDB ids; an entry that is not a positive integer is dropped. */
export function resolveStreaming(settings: MediaLibrarySettings): StreamingSettings {
  const services: number[] = []
  for (const raw of settings.streamingServices) {
    const id = Number(raw.trim())
    if (Number.isInteger(id) && id > 0 && !services.includes(id)) services.push(id)
  }
  return { region: settings.streamingRegion.trim(), services }
}

export const MEDIA_LIBRARY_CLUSTER_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'series',
      title: 'Sonarr',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.title',
      fields: [
        {
          type: 'boolean',
          key: 'seriesArrSourceEnabled',
          label: 'Use as a source',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrSourceEnabled.label',
          description: 'Off: the address and key stay saved',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrSourceEnabled.description',
        },
      ],
    },
    {
      id: 'seriesConnection',
      title: 'Sonarr connection',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_seriesConnection.title',
      fields: [
        {
          type: 'text',
          key: 'seriesArrUrl',
          label: 'Address',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrUrl.label',
          description:
            'Address of the series app, for example http://192.168.1.20:8989. Empty turns the source off.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrUrl.description',
        },
        {
          type: 'password',
          key: 'seriesArrKey',
          label: 'API key',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrKey.label',
        },
      ],
    },
    {
      id: 'seriesFolders',
      title: 'Sonarr folders',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_seriesFolders.title',
      fields: [
        {
          type: 'text',
          key: 'seriesPathFrom',
          label: 'In Sonarr',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathFrom.label',
          description: 'The library folder as the series app sees it, for example /tv.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathFrom.description',
        },
        {
          type: 'node-path',
          key: 'seriesPathTo',
          node: { kind: 'hub' },
          list: false,
          pick: 'directory',
          label: 'On this hub',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathTo.label',
          description: 'Where the same folder is mounted on this hub.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathTo.description',
        },
      ],
    },
    {
      id: 'seriesImport',
      title: 'Sonarr import',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_seriesImport.title',
      fields: [
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__arr-follow-preview-series',
          label: 'See what would be imported',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.__arr-follow-preview-series.label',
          description:
            'Lists the series Sonarr monitors that would be followed here. Writes nothing.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.__arr-follow-preview-series.description',
          buttonLabel: 'Preview',
          action: 'arrFollowImportPreview',
          paramsStatic: { kind: 'series' },
          successMessage: '{message}',
        },
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__arr-follow-run-series',
          label: 'Import followed series',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.__arr-follow-run-series.label',
          description:
            'Follows every series Sonarr monitors. Those already followed stay as they are.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.__arr-follow-run-series.description',
          buttonLabel: 'Import follows',
          action: 'arrFollowImportRun',
          variant: 'primary',
          paramsStatic: { kind: 'series' },
          confirmMessage: 'Follow every series Sonarr monitors?',
          confirmMessageKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.__arr-follow-run-series.confirmMessage',
          successMessage: '{message}',
        },
      ],
    },
    {
      id: 'movies',
      title: 'Radarr',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.title',
      fields: [
        {
          type: 'boolean',
          key: 'moviesArrSourceEnabled',
          label: 'Use as a source',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrSourceEnabled.label',
          description: 'Off: the address and key stay saved',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrSourceEnabled.description',
        },
      ],
    },
    {
      id: 'moviesConnection',
      title: 'Radarr connection',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_moviesConnection.title',
      fields: [
        {
          type: 'text',
          key: 'moviesArrUrl',
          label: 'Address',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrUrl.label',
          description:
            'Address of the movies app, for example http://192.168.1.20:7878. Empty turns the source off.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrUrl.description',
        },
        {
          type: 'password',
          key: 'moviesArrKey',
          label: 'API key',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrKey.label',
        },
      ],
    },
    {
      id: 'moviesFolders',
      title: 'Radarr folders',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_moviesFolders.title',
      fields: [
        {
          type: 'text',
          key: 'moviesPathFrom',
          label: 'In Radarr',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathFrom.label',
          description: 'The library folder as the movies app sees it, for example /movies.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathFrom.description',
        },
        {
          type: 'node-path',
          key: 'moviesPathTo',
          node: { kind: 'hub' },
          list: false,
          pick: 'directory',
          label: 'On this hub',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathTo.label',
          description: 'Where the same folder is mounted on this hub.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathTo.description',
        },
      ],
    },
    {
      id: 'moviesImport',
      title: 'Radarr import',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_moviesImport.title',
      fields: [
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__arr-follow-preview-movies',
          label: 'See what would be imported',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.__arr-follow-preview-movies.label',
          description:
            'Lists the movies Radarr monitors that would be followed here. Writes nothing.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.__arr-follow-preview-movies.description',
          buttonLabel: 'Preview',
          action: 'arrFollowImportPreview',
          paramsStatic: { kind: 'movie' },
          successMessage: '{message}',
        },
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__arr-follow-run-movies',
          label: 'Import followed movies',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.__arr-follow-run-movies.label',
          description:
            'Follows every movie Radarr monitors. Those already followed stay as they are.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.__arr-follow-run-movies.description',
          buttonLabel: 'Import follows',
          action: 'arrFollowImportRun',
          variant: 'primary',
          paramsStatic: { kind: 'movie' },
          confirmMessage: 'Follow every movie Radarr monitors?',
          confirmMessageKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.__arr-follow-run-movies.confirmMessage',
          successMessage: '{message}',
        },
      ],
    },
    {
      id: 'folders',
      title: 'Series and movies',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.title',
      fields: [
        {
          type: 'node-path',
          key: 'folderRoots',
          node: { kind: 'hub' },
          list: true,
          listStorage: 'lines',
          pick: 'directory',
          label: 'Folders',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.folderRoots.label',
          description: 'Folders on this hub. Files the arr apps do not know are added from here.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.folderRoots.description',
        },
      ],
    },
    {
      id: 'videos',
      title: 'Personal videos',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_videos.title',
      fields: [
        {
          type: 'node-path',
          key: 'videoRoots',
          node: { kind: 'hub' },
          list: true,
          listStorage: 'lines',
          pick: 'directory',
          label: 'Video folders',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.videoRoots.label',
          description:
            'Folders on this hub. Everything here is a video: a first-level folder is an album, files directly inside are loose videos. No online lookup is made. Moving a folder between Folders and Video folders creates its items again; their watch progress does not carry over.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.videoRoots.description',
        },
      ],
    },
    {
      id: 'updates',
      title: 'Updating',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_updates.title',
      fields: [
        {
          type: 'select',
          key: 'rescanMinutes',
          label: 'Rescan',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.label',
          default: '60',
          options: [
            {
              value: '0',
              label: 'Only when asked',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_0',
            },
            {
              value: '15',
              label: 'Every 15 minutes',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_15',
            },
            {
              value: '30',
              label: 'Every 30 minutes',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_30',
            },
            {
              value: '60',
              label: 'Every hour',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_60',
            },
            {
              value: '180',
              label: 'Every 3 hours',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_180',
            },
            {
              value: '360',
              label: 'Every 6 hours',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_360',
            },
            {
              value: '720',
              label: 'Every 12 hours',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_720',
            },
            {
              value: '1440',
              label: 'Once a day',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.o_1440',
            },
          ],
        },
        {
          type: 'select',
          key: 'readyGroupWindowMin',
          label: 'Group new episodes',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.label',
          description:
            'New episodes of a followed series that arrive within this quiet window are announced once, as one "ready to watch" event.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.description',
          default: '10',
          options: [
            {
              value: '1',
              label: '1 minute',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.o_1',
            },
            {
              value: '5',
              label: '5 minutes',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.o_5',
            },
            {
              value: '10',
              label: '10 minutes',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.o_10',
            },
            {
              value: '15',
              label: '15 minutes',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.o_15',
            },
            {
              value: '30',
              label: '30 minutes',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.o_30',
            },
            {
              value: '60',
              label: '1 hour',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.o_60',
            },
            {
              value: '120',
              label: '2 hours',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_folders.readyGroupWindowMin.o_120',
            },
          ],
        },
        {
          type: 'number',
          key: 'binKeepDays',
          label: 'Keep binned files for (days)',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.binKeepDays.label',
          description:
            'A file moved to the bin is deleted for good after this many days, and its disk space is free only then. A lower number applies only to files moved from now on.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.binKeepDays.description',
          min: 1,
          max: MEDIA_BIN_KEEP_DAYS_MAX,
        },
      ],
    },
    {
      id: 'analysis',
      title: 'What to prepare',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_analysis.title',
      fields: [
        {
          type: 'boolean',
          key: 'trickplay',
          label: 'Previews on the seek bar',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.trickplay.label',
          description: 'The pictures while you move through a video',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.trickplay.description',
        },
        {
          type: 'boolean',
          key: 'markers',
          label: 'Skip intro and credits',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.markers.label',
          description: 'Finds by itself where they start and end',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.markers.description',
        },
      ],
    },
    {
      id: 'analysisWhen',
      title: 'When',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_analysisWhen.title',
      description:
        'New titles are analysed right away, at any hour. The rest waits for these hours of the hub, which may cross midnight; the same start and end means all day, and an empty or invalid value uses 01:00–07:00. Leave the pause empty for none.',
      descriptionKey: 'media-library:mediaLibraryAddon.clusterSettings.s_analysisWhen.description',
      fields: [
        {
          type: 'text',
          key: 'analysisWindowStart',
          placeholder: 'HH:MM',
          pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
          label: 'From',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.analysisWindowStart.label',
        },
        {
          type: 'text',
          key: 'analysisWindowEnd',
          placeholder: 'HH:MM',
          pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
          label: 'To',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.analysisWindowEnd.label',
        },
        {
          type: 'text',
          key: 'analysisPauseStart',
          placeholder: 'HH:MM',
          pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
          label: 'Pause from',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.analysisPauseStart.label',
        },
        {
          type: 'text',
          key: 'analysisPauseEnd',
          placeholder: 'HH:MM',
          pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
          label: 'Pause to',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.analysisPauseEnd.label',
        },
      ],
    },
    {
      id: 'metadata',
      title: 'Metadata',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_metadata.title',
      fields: [
        {
          type: 'info',
          key: 'providersGuide',
          label: 'How to get the keys',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.providersGuide.label',
          format: 'html',
          content: PROVIDERS_GUIDE_EN,
          contentKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.providersGuide.content',
        },
        {
          type: 'editable-array',
          key: 'metadataProviders',
          label: 'Metadata providers',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataProviders.label',
          description:
            'Asked from the top down: the first answer to a field wins. Move a row to change the order. A provider that needs a key and has none is skipped.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataProviders.description',
          default: defaultProviderRows(),
          reorderable: true,
          fixedRows: true,
          itemIdKey: 'id',
          rowTitleTemplate: '{name}',
          // id and name are data of the row, never typed: a showWhen that never matches hides them
          itemFields: [
            {
              type: 'text',
              key: 'id',
              label: 'Provider',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataProviders.id.label',
              showWhen: { field: 'id', equals: '' },
            },
            {
              type: 'text',
              key: 'name',
              label: 'Name',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataProviders.name.label',
              showWhen: { field: 'id', equals: '' },
            },
            {
              type: 'boolean',
              key: 'enabled',
              label: 'Use this provider',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataProviders.enabled.label',
            },
            {
              type: 'password',
              key: 'apiKey',
              label: 'API key or token',
              labelKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataProviders.apiKey.label',
              description:
                'The key of your own account, stored in the keychain. Without it this provider is skipped.',
              descriptionKey:
                'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataProviders.apiKey.description',
              showWhen: { field: 'id', in: [...KEYED_STEPS] },
            },
          ],
        },
      ],
    },
    {
      id: 'streaming',
      title: 'Where to watch',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_streaming.title',
      fields: [
        {
          type: 'text',
          key: 'streamingRegion',
          label: 'Region',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_streaming.streamingRegion.label',
          description:
            'Two-letter country code, for example DE. A followed movie is out from its home release in this country, else in any. Empty uses the region of the server language. Needs the TMDB token.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_streaming.streamingRegion.description',
        },
        {
          type: 'multiselect',
          key: 'streamingServices',
          label: 'Streaming services',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_streaming.streamingServices.label',
          description:
            'Search shows titles missing from the library. Netflix, Amazon Prime Video and Disney Plus get an "Open in" button that opens their own search; any other service shares one "Where to watch" button. Another service: type its TMDB watch-provider id. Empty turns it off.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_streaming.streamingServices.description',
          options: STREAMING_SERVICE_OPTIONS,
          creatable: true,
        },
      ],
    },
    {
      id: 'subtitles',
      title: 'OpenSubtitles',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_subtitles.title',
      description:
        'Subtitles provided by OpenSubtitles.com (https://opensubtitles.com). Downloads work without an account, 5 a day; your own free account raises them to 20. Set both the username and the password, or neither.',
      descriptionKey: 'media-library:mediaLibraryAddon.clusterSettings.s_subtitles.description',
      fields: [
        {
          type: 'password',
          key: 'opensubtitlesUsername',
          label: 'Username',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_subtitles.opensubtitlesUsername.label',
          description:
            'Your username on opensubtitles.com, not your e-mail address. Optional. Stored in the keychain.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_subtitles.opensubtitlesUsername.description',
        },
        {
          type: 'password',
          key: 'opensubtitlesPassword',
          label: 'Password',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_subtitles.opensubtitlesPassword.label',
          description: 'Optional. Stored in the keychain.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_subtitles.opensubtitlesPassword.description',
        },
      ],
    },
    {
      id: 'plex',
      title: 'Plex',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.title',
      fields: [
        {
          type: 'text',
          key: 'plexUrl',
          label: 'Address',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexUrl.label',
          description:
            'Address of the Plex Media Server, for example http://192.168.1.20:32400. Used only when you press Preview or Import: nothing is linked or kept in sync.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexUrl.description',
        },
        {
          type: 'password',
          key: 'plexToken',
          label: 'Token',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexToken.label',
          description: "The server owner's X-Plex-Token. Stored in the keychain.",
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexToken.description',
        },
      ],
    },
    {
      id: 'plexFolders',
      title: 'Plex folders',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plexFolders.title',
      fields: [
        {
          type: 'text',
          key: 'plexPathFrom',
          label: 'In Plex',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathFrom.label',
          description:
            'The library folder as Plex sees it, for example /data/movies. Used to match files by path when the ids do not match.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathFrom.description',
        },
        {
          type: 'node-path',
          key: 'plexPathTo',
          node: { kind: 'hub' },
          list: false,
          pick: 'directory',
          label: 'On this hub',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathTo.label',
          description: 'Where the same folder is mounted on this hub.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathTo.description',
        },
      ],
    },
    {
      id: 'plexUsers',
      title: 'Who is who',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plexUsers.title',
      fields: [
        {
          type: 'textarea',
          key: 'plexUserMap',
          label: 'Plex user to Dominevo user',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexUserMap.label',
          description:
            'One "plexName = dominevoUsername" per line. Without a line a Plex user is matched by username, title or email.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexUserMap.description',
        },
      ],
    },
    {
      id: 'plexImport',
      title: 'Plex import',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plexImport.title',
      description: 'Reads Plex only when you press. Nothing stays linked.',
      descriptionKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plexImport.description',
      fields: [
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__plex-import-preview',
          label: 'See what would be imported',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.__plex-import-preview.label',
          description:
            'Reads Plex and works out what would be imported per user. Writes nothing. Save the settings first.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.__plex-import-preview.description',
          buttonLabel: 'Preview',
          action: 'plexImportPreview',
          successMessage: '{message}',
        },
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__plex-import-run',
          label: 'Import what you have watched',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.__plex-import-run.label',
          description:
            "Imports watched state, resume positions and Plex's TMDB/TVDB/IMDb ids. Safe to run again: a newer Dominevo position is never overwritten.",
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.__plex-import-run.description',
          buttonLabel: 'Import',
          action: 'plexImportRun',
          variant: 'primary',
          confirmMessage: 'Import watch history and ids from Plex now?',
          confirmMessageKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.__plex-import-run.confirmMessage',
          successMessage: '{message}',
        },
      ],
    },
    {
      id: 'arrimport',
      title: 'Import from Sonarr/Radarr',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_arrimport.title',
      fields: [
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__arr-import-preview',
          label: 'Preview the Sonarr/Radarr import',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_arrimport.__arr-import-preview.label',
          description:
            'First add the arr library folders (as this hub sees them) to Folders, switch off the Sonarr and Radarr sources (or clear their URL and key), and rescan. Preview links each Sonarr/Radarr item to the folder item with the same file and counts what would move: watch state, watchlist, blocks, pins, markers. Writes nothing.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_arrimport.__arr-import-preview.description',
          buttonLabel: 'Preview',
          action: 'arrImportPreview',
          successMessage: '{message}',
        },
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__arr-import-run',
          label: 'Import from Sonarr/Radarr',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_arrimport.__arr-import-run.label',
          description:
            'Moves the state of every linked item onto its folder item, then removes the Sonarr/Radarr item. Items with no matching file are kept. Safe to run again: a second run moves nothing. Run the preview first.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_arrimport.__arr-import-run.description',
          buttonLabel: 'Import',
          action: 'arrImportRun',
          variant: 'primary',
          confirmMessage:
            'Move watch state and the other per-item state from Sonarr/Radarr items onto the folder items now?',
          confirmMessageKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_arrimport.__arr-import-run.confirmMessage',
          successMessage: '{message}',
        },
      ],
    },
  ],
}

/** The settings chosen from a list of intervals: stored as numbers or, once chosen, as the option's text. */
const INTERVAL_KEYS: ReadonlySet<string> = new Set(['rescanMinutes', 'readyGroupWindowMin'])

/** A write with each interval that arrived as the text of a number turned back into the number. */
export function storedIntervals(patch: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(patch).map(([key, value]) =>
      INTERVAL_KEYS.has(key) && typeof value === 'string' && /^\d+$/.test(value)
        ? [key, Number(value)]
        : [key, value],
    ),
  )
}

/**
 * The served form with each interval as the text a list can show: the stored number, else the
 * default. A stored value the list does not have is added to it, so opening the page never changes it.
 */
export function presentIntervals(form: ConfigUISchemaWithValues): ConfigUISchemaWithValues {
  return {
    ...form,
    sections: form.sections.map((section) => ({
      ...section,
      fields: section.fields.map((field) => {
        if (field.type !== 'select' || !INTERVAL_KEYS.has(field.key)) return field
        const held: unknown = field.value ?? field.default
        if (typeof held !== 'number' && typeof held !== 'string') return field
        const value = String(held)
        if (field.options.some((option) => option.value === value)) return { ...field, value }
        const options = [...field.options, { value, label: `${value} min` }]
        return { ...field, value, options }
      }),
    })),
  }
}
