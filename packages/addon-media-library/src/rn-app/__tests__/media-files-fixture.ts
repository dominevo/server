/** Invented answers of the file and bin methods. */
import type {
  MediaBinList,
  MediaBinPreview,
  MediaFileHistory,
  MediaTitleFile,
  MediaTitleFiles,
} from '@dominevo/types'

export function file(over: Partial<MediaTitleFile> & { readonly id: string }): MediaTitleFile {
  return {
    name: `Sample S02E0${over.id.slice(-1)}.mkv`,
    bytes: 1_800_000_000,
    quality: '1080p',
    codec: 'h264',
    container: 'mkv',
    seasonNumber: 2,
    episodeNumbers: [1],
    duplicate: false,
    state: 'free',
    ...over,
  }
}

export const E2 = file({ id: 'f2', episodeNumbers: [2], bytes: 1_700_000_000 })
export const E3 = file({
  id: 'f3',
  episodeNumbers: [3],
  quality: '2160p',
  codec: 'hevc',
  duplicate: true,
})
export const E3_COPY = file({
  id: 'f4',
  episodeNumbers: [3],
  quality: '720p',
  bytes: 800_000_000,
  duplicate: true,
})
export const E5 = file({ id: 'f5', episodeNumbers: [5], state: 'playing' })

export const TITLE: MediaTitleFiles = {
  itemId: 's1',
  title: 'Sample series',
  kind: 'series',
  followed: true,
  sharedManager: false,
  folders: [{ path: '/media/series/Sample series', freeBytes: null }],
  totalBytes: 6_100_000_000,
  fileCount: 4,
  seasons: [{ seasonNumber: 2, bytes: 6_100_000_000, files: [E2, E3, E3_COPY, E5] }],
  extras: { count: 3, bytes: 500_000_000 },
  keepDays: 30,
}

export function preview(over: Partial<MediaBinPreview> = {}): MediaBinPreview {
  return {
    files: [{ ...E2, extras: [{ name: 'Sample S02E02.srt', bytes: 1000 }] }],
    totalBytes: 1_700_001_000,
    followed: true,
    refetchedEpisodes: [{ seasonNumber: 2, episodeNumber: 2 }],
    refetchedMovie: false,
    stopFetching: 'unavailable',
    sharedManager: false,
    keepDays: 30,
    ...over,
  }
}

export const BIN: MediaBinList = {
  keepDays: 30,
  totalBytes: 2_500_000_000,
  entries: [
    {
      id: 'b1',
      itemId: 's1',
      title: 'Sample series',
      kind: 'series',
      files: 2,
      bytes: 2_500_000_000,
      binnedAt: 1,
      daysLeft: 12,
      folder: 'configured',
    },
  ],
}

export const HISTORY: MediaFileHistory = [
  {
    id: 'h1',
    at: Date.now(),
    userName: 'Sam',
    operation: 'bin',
    itemId: 's1',
    title: 'Sample series',
    files: 2,
    bytes: 2_500_000_000,
    kept: 0,
  },
]
