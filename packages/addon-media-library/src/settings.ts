import type { ConfigUISchema } from '@dominevo/types'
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

/** Orders saved by the defaults of earlier versions (TVmaze first, with or without TMDB): they mean "the default". */
const LEGACY_DEFAULT_ORDER = /^local[\s,]+arr[\s,]+tvmaze(?:[\s,]+tmdb)?$/i

function isStep(value: string): value is MetadataStep {
  return METADATA_STEPS.some((step) => step === value)
}

/** The steps that are on, in the operator's order; a name left out of the list is off, an unknown one is ignored. */
export function resolveMetadataSteps(settings: MediaLibrarySettings): readonly MetadataStep[] {
  const on: Readonly<Record<MetadataStep, boolean>> = {
    local: settings.metadataLocalEnabled,
    arr: settings.metadataArrEnabled,
    tvmaze: settings.metadataTvmazeEnabled,
    tmdb: settings.tmdbToken !== '',
    tvdb: settings.tvdbApiKey !== '',
    omdb: settings.omdbApiKey !== '',
    anilist: settings.metadataAnilistEnabled,
    fanart: settings.fanartApiKey !== '',
  }
  const order = LEGACY_DEFAULT_ORDER.test(settings.metadataOrder.trim())
    ? DEFAULT_METADATA_ORDER.join(',')
    : settings.metadataOrder
  const out: MetadataStep[] = []
  for (const name of order.split(/[\s,]+/)) {
    const step = name.toLowerCase()
    if (isStep(step) && on[step] && !out.includes(step)) out.push(step)
  }
  return out
}

const TMDB_GUIDE_EN =
  '<ol><li>Create a free account on <a href="https://www.themoviedb.org/signup">themoviedb.org</a>.</li>' +
  '<li>Open <a href="https://www.themoviedb.org/settings/api">Settings, API</a> and request a Developer key (personal, non-commercial use).</li>' +
  '<li>Copy the <strong>API Read Access Token</strong> (the long one, not the short API Key) and paste it below.</li></ol>' +
  'Titles and ids of your library are sent to TMDB to look them up. No key ships with Dominevo: every installation uses its own.'

export const MediaLibrarySettingsSchema = z.object({
  seriesArrUrl: BaseUrlSchema.default(''),
  seriesArrKey: z.string().default(''),
  /** Where the series app sees the library, and where this node mounts it. */
  seriesPathFrom: z.string().default(''),
  seriesPathTo: z.string().default(''),
  moviesArrUrl: BaseUrlSchema.default(''),
  moviesArrKey: z.string().default(''),
  moviesPathFrom: z.string().default(''),
  moviesPathTo: z.string().default(''),
  /** Plain folders walked for files the arr apps do not know, one absolute path per line. */
  folderRoots: z.string().default(''),
  rescanMinutes: z.number().int().min(0).default(60),
  /** The order the metadata steps are asked in, comma separated; the first answer to a field wins (D1125). */
  metadataOrder: z.string().default(DEFAULT_METADATA_ORDER.join(',')),
  metadataLocalEnabled: z.boolean().default(true),
  metadataArrEnabled: z.boolean().default(true),
  metadataTvmazeEnabled: z.boolean().default(true),
  /** TMDB "API Read Access Token", created by the operator on their own account; empty turns TMDB off. */
  tmdbToken: z.string().meta({ secret: true }).default(''),
  /** TheTVDB v4 API key; empty turns TheTVDB off. */
  tvdbApiKey: z.string().meta({ secret: true }).default(''),
  /** Fanart.tv personal API key (pictures only); empty turns Fanart.tv off. */
  fanartApiKey: z.string().meta({ secret: true }).default(''),
  /** OMDb API key; empty turns OMDb off. */
  omdbApiKey: z.string().meta({ secret: true }).default(''),
  /** AniList needs no key; anime titles are sent to it when this is on. */
  metadataAnilistEnabled: z.boolean().default(false),
  /** The Plex import (a one-shot, re-runnable action): the server, a token, and how paths and users line up. */
  plexUrl: BaseUrlSchema.default(''),
  plexToken: z.string().meta({ secret: true }).default(''),
  plexPathFrom: z.string().default(''),
  plexPathTo: z.string().default(''),
  plexUserMap: z.string().default(''),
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
  readonly folderRoots: readonly string[]
  /** The metadata steps that are on, in order. Absent means the default order. */
  readonly metadataSteps?: readonly MetadataStep[]
  /** The installation's TMDB token; empty when TMDB is off. */
  readonly tmdbToken?: string
  /** The installation's own keys for the other keyed providers; empty when off. */
  readonly tvdbApiKey?: string
  readonly fanartApiKey?: string
  readonly omdbApiKey?: string
}

/** A source is on only when both its URL and key are set; a half-filled one is off, not guessed. */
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
  return {
    series: pick(
      settings.seriesArrUrl,
      settings.seriesArrKey,
      settings.seriesPathFrom,
      settings.seriesPathTo,
    ),
    movies: pick(
      settings.moviesArrUrl,
      settings.moviesArrKey,
      settings.moviesPathFrom,
      settings.moviesPathTo,
    ),
    folderRoots: settings.folderRoots
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
    metadataSteps: resolveMetadataSteps(settings),
    tmdbToken: settings.tmdbToken,
    tvdbApiKey: settings.tvdbApiKey,
    fanartApiKey: settings.fanartApiKey,
    omdbApiKey: settings.omdbApiKey,
  }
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

export const MEDIA_LIBRARY_CLUSTER_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'series',
      title: 'Series source',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.title',
      fields: [
        {
          type: 'text',
          key: 'seriesArrUrl',
          label: 'Sonarr URL',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrUrl.label',
          description:
            'Address of the series app, for example http://192.168.1.20:8989. Empty turns the source off.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrUrl.description',
        },
        {
          type: 'password',
          key: 'seriesArrKey',
          label: 'Sonarr API key',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesArrKey.label',
        },
        {
          type: 'text',
          key: 'seriesPathFrom',
          label: 'Path in Sonarr',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathFrom.label',
          description: 'The library folder as the series app sees it, for example /tv.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathFrom.description',
        },
        {
          type: 'text',
          key: 'seriesPathTo',
          label: 'Path on this hub',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathTo.label',
          description: 'Where the same folder is mounted on this hub.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_series.seriesPathTo.description',
        },
      ],
    },
    {
      id: 'movies',
      title: 'Movies source',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.title',
      fields: [
        {
          type: 'text',
          key: 'moviesArrUrl',
          label: 'Radarr URL',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrUrl.label',
          description:
            'Address of the movies app, for example http://192.168.1.20:7878. Empty turns the source off.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrUrl.description',
        },
        {
          type: 'password',
          key: 'moviesArrKey',
          label: 'Radarr API key',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesArrKey.label',
        },
        {
          type: 'text',
          key: 'moviesPathFrom',
          label: 'Path in Radarr',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathFrom.label',
          description: 'The library folder as the movies app sees it, for example /movies.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathFrom.description',
        },
        {
          type: 'text',
          key: 'moviesPathTo',
          label: 'Path on this hub',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathTo.label',
          description: 'Where the same folder is mounted on this hub.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_movies.moviesPathTo.description',
        },
      ],
    },
    {
      id: 'folders',
      title: 'Folders',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.title',
      fields: [
        {
          type: 'textarea',
          key: 'folderRoots',
          label: 'Folders to walk',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.folderRoots.label',
          description:
            'One absolute path per line. Files the arr apps do not know are added from here.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.folderRoots.description',
        },
        {
          type: 'number',
          key: 'rescanMinutes',
          label: 'Rescan every (minutes)',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.label',
          description: '0 scans only when asked.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_folders.rescanMinutes.description',
          min: 0,
        },
      ],
    },
    {
      id: 'metadata',
      title: 'Metadata',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_metadata.title',
      fields: [
        {
          type: 'text',
          key: 'metadataOrder',
          label: 'Metadata order',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataOrder.label',
          description:
            'Comma separated, first answer to a field wins: local (files next to the media), arr, tmdb, tvmaze, tvdb, omdb, anilist, fanart (a keyed one needs its key). A name left out is off.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataOrder.description',
        },
        {
          type: 'boolean',
          key: 'metadataLocalEnabled',
          label: 'Read local files',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataLocalEnabled.label',
          description: 'NFO files and posters next to the media.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataLocalEnabled.description',
        },
        {
          type: 'boolean',
          key: 'metadataArrEnabled',
          label: 'Use Sonarr and Radarr',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataArrEnabled.label',
        },
        {
          type: 'boolean',
          key: 'metadataTvmazeEnabled',
          label: 'Look up series on TVmaze',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataTvmazeEnabled.label',
          description:
            'Fills what the other steps left empty. Needs no account; sends the series title to TVmaze.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataTvmazeEnabled.description',
        },
        {
          type: 'info',
          key: 'tmdbGuide',
          label: 'TMDB: how to get a token',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_metadata.tmdbGuide.label',
          format: 'html',
          content: TMDB_GUIDE_EN,
          contentKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.tmdbGuide.content',
        },
        {
          type: 'password',
          key: 'tmdbToken',
          label: 'TMDB access token',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_metadata.tmdbToken.label',
          description:
            'The API Read Access Token of your own TMDB account. Empty turns TMDB off. Stored in the keychain.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.tmdbToken.description',
        },
        {
          type: 'password',
          key: 'tvdbApiKey',
          label: 'TheTVDB API key',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_metadata.tvdbApiKey.label',
          description:
            'The v4 API key of your own TheTVDB account. Empty turns TheTVDB off. Stored in the keychain.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.tvdbApiKey.description',
        },
        {
          type: 'password',
          key: 'omdbApiKey',
          label: 'OMDb API key',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_metadata.omdbApiKey.label',
          description:
            'The API key of your own OMDb account. Empty turns OMDb off. Stored in the keychain.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.omdbApiKey.description',
        },
        {
          type: 'password',
          key: 'fanartApiKey',
          label: 'Fanart.tv API key',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_metadata.fanartApiKey.label',
          description:
            'The personal API key of your own Fanart.tv account; it only adds posters and backgrounds. Empty turns Fanart.tv off. Stored in the keychain.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.fanartApiKey.description',
        },
        {
          type: 'boolean',
          key: 'metadataAnilistEnabled',
          label: 'Look up anime on AniList',
          labelKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataAnilistEnabled.label',
          description:
            'Needs no account; sends titles to AniList and fills anime that the other steps left empty.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_metadata.metadataAnilistEnabled.description',
        },
      ],
    },
    {
      id: 'plex',
      title: 'Import from Plex',
      titleKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.title',
      fields: [
        {
          type: 'text',
          key: 'plexUrl',
          label: 'Plex server URL',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexUrl.label',
          description:
            'Address of the Plex Media Server, for example http://192.168.1.20:32400. Used only when you press Preview or Import: nothing is linked or kept in sync.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexUrl.description',
        },
        {
          type: 'password',
          key: 'plexToken',
          label: 'Plex token',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexToken.label',
          description: "The server owner's X-Plex-Token. Stored in the keychain.",
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexToken.description',
        },
        {
          type: 'text',
          key: 'plexPathFrom',
          label: 'Path in Plex',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathFrom.label',
          description:
            'The library folder as Plex sees it, for example /data/movies. Used to match files by path when the ids do not match.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathFrom.description',
        },
        {
          type: 'text',
          key: 'plexPathTo',
          label: 'Path on this hub',
          labelKey: 'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathTo.label',
          description: 'Where the same folder is mounted on this hub.',
          descriptionKey:
            'media-library:mediaLibraryAddon.clusterSettings.s_plex.plexPathTo.description',
        },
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
        {
          type: 'addon-action-button',
          addonId: 'media-library',
          key: '__plex-import-preview',
          label: 'Preview the Plex import',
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
          label: 'Import from Plex',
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
          successMessage: '{message}',
        },
      ],
    },
  ],
}
