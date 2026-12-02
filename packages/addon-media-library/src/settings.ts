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
  ],
}
