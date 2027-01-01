import type { ArrFetch } from '../arr-client.js'
import type { FileStat, ScanDeps } from '../scanner.js'
import type { ProbeResult } from '../probe.js'
import type { ResolvedSources } from '../settings.js'
import type { LibraryDb } from '../db.js'
import type { IScopedLogger } from '@dominevo/types'

export const SERIES_SOURCE = {
  baseUrl: 'http://sonarr.test',
  apiKey: 'k-series',
  pathFrom: '/tv',
  pathTo: '/mnt/tv',
}
export const MOVIES_SOURCE = {
  baseUrl: 'http://radarr.test',
  apiKey: 'k-movies',
  pathFrom: '/movies',
  pathTo: '/mnt/movies',
}

export const ARR_SOURCES: ResolvedSources = {
  series: SERIES_SOURCE,
  movies: MOVIES_SOURCE,
  folderRoots: [],
}

/** Two series (one episode each with a file) and one movie, as the arr apps answer them. */
export function arrAnswers(overrides: { readonly movies?: unknown } = {}): ArrFetch {
  return async (url, apiKey) => {
    if (url.endsWith('/api/v3/series')) {
      if (apiKey !== 'k-series') throw new Error('bad key')
      return [
        {
          id: 1,
          title: 'The Alpha Show',
          year: 2020,
          tvdbId: 11,
          added: '2024-01-01T00:00:00Z',
          images: [{ coverType: 'poster', url: '/MediaCover/1/poster.jpg' }],
        },
        {
          id: 2,
          title: 'Béta',
          year: 2021,
          tvdbId: 22,
          added: '2024-02-01T00:00:00Z',
          images: [],
        },
      ]
    }
    if (url.includes('/api/v3/episode?seriesId=1')) {
      return [
        {
          id: 101,
          title: 'Pilot',
          seasonNumber: 1,
          episodeNumber: 1,
          episodeFile: { path: '/tv/Alpha/S01E01.mkv' },
          images: [{ coverType: 'screenshot', url: '/MediaCover/1/101-720.jpg' }],
        },
      ]
    }
    if (url.includes('/api/v3/episode?seriesId=2')) {
      return [
        {
          id: 201,
          title: 'Uno',
          seasonNumber: 1,
          episodeNumber: 1,
          episodeFile: null,
          images: [{ coverType: 'screenshot', url: 'https://artworks.example.com/e/201.jpg' }],
        },
      ]
    }
    if (url.endsWith('/api/v3/movie')) {
      return (
        overrides.movies ?? [
          {
            id: 7,
            title: 'Gamma',
            year: 2019,
            tmdbId: 77,
            imdbId: 'tt77',
            added: '2024-03-01T00:00:00Z',
            images: [],
            movieFile: { path: '/movies/Gamma (2019)/gamma.mkv' },
          },
        ]
      )
    }
    throw new Error(`unexpected ${url}`)
  }
}

export interface ScanRig {
  readonly deps: ScanDeps
  readonly probed: string[]
  readonly files: Map<string, FileStat>
}

export function scanRig(
  db: LibraryDb,
  logger: IScopedLogger,
  arrFetch: ArrFetch = arrAnswers(),
): ScanRig {
  const files = new Map<string, FileStat>([
    ['/mnt/tv/Alpha/S01E01.mkv', { size: 1000, mtimeMs: 1 }],
    ['/mnt/movies/Gamma (2019)/gamma.mkv', { size: 2000, mtimeMs: 2 }],
  ])
  const probed: string[] = []
  let clock = 1_000_000
  const result: ProbeResult = {
    container: 'mkv',
    durationMs: 3_600_000,
    streams: [
      {
        index: 0,
        kind: 'video',
        codec: 'h264',
        profile: null,
        language: null,
        channels: null,
        bitDepth: 8,
        hdr: null,
        width: 1920,
        height: 1080,
        isDefault: true,
        isForced: false,
        title: null,
        isHearingImpaired: false,
      },
    ],
    chapters: [
      { startSec: 0, endSec: 90, title: 'Intro' },
      { startSec: 90, endSec: 3600, title: null },
    ],
  }
  return {
    probed,
    files,
    deps: {
      db,
      logger,
      arrFetch,
      walk: async () => ({ files: [], complete: true, unreadable: [] }),
      stat: async (path) => files.get(path) ?? null,
      probe: async (path) => {
        probed.push(path)
        return { ...result, container: `probed:${path}` }
      },
      now: () => (clock += 1000),
    },
  }
}
