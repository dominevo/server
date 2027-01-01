/** Invented answers of the folder and move methods. */
import type {
  MediaMovePreview,
  MediaMoveStatus,
  MediaMoveTargets,
  MediaUseFolderPreview,
} from '@dominevo/types'

export const TARGETS: MediaMoveTargets = {
  itemId: 's1',
  kind: 'series',
  from: ['/media/series/Sample series'],
  suggestedName: 'Sample series',
  folders: [
    {
      id: 'lib1',
      path: '/media/series',
      freeBytes: 1_100_000_000_000,
      sameDisk: true,
      current: true,
      existing: ['Sample series'],
    },
    {
      id: 'lib2',
      path: '/media/series-2',
      freeBytes: null,
      sameDisk: false,
      current: false,
      existing: ['Sample series (old)'],
    },
  ],
}

export function movePreview(over: Partial<MediaMovePreview> = {}): MediaMovePreview {
  return {
    from: ['/media/series/Sample series'],
    to: '/media/series-2/Sample series',
    videos: 25,
    otherFiles: 31,
    totalBytes: 38_200_000_000,
    copyBytes: 38_200_000_000,
    sameDisk: false,
    freeBytesAfter: 3_100_000_000_000,
    sharedManager: false,
    refused: [],
    present: [],
    emptyLibrary: false,
    refusal: null,
    ...over,
  }
}

export function usePreview(over: Partial<MediaUseFolderPreview> = {}): MediaUseFolderPreview {
  return {
    from: ['/media/series/Sample series'],
    to: '/media/series-2/Sample series',
    found: 24,
    total: 25,
    missing: [{ seasonNumber: 2, episodeNumber: 6, name: 'Sample S02E06.mkv' }],
    historyLost: 0,
    refusal: null,
    ...over,
  }
}

export function running(over: Partial<MediaMoveStatus> = {}): MediaMoveStatus {
  return {
    operationId: 'mv1',
    startedByYou: true,
    itemId: 's1',
    title: 'Sample series',
    state: 'running',
    step: 'copy',
    filesDone: 9,
    filesTotal: 25,
    filesKept: 0,
    bytesDone: 14_300_000_000,
    bytesTotal: 38_200_000_000,
    currentFile: 'Sample S01E10.mkv',
    secondsLeft: 350,
    waitingForPlayback: false,
    canStop: true,
    reason: null,
    keptFiles: [],
    ...over,
  }
}
