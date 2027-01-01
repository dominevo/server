/**
 * The shapes of the files of a title, the bin and its history (`media-library`). Administrators only.
 * A client names things by opaque id and never sends a path; a path in an answer is display text.
 */
import { z } from 'zod'
import { NonEmptyString, NonNegativeInt } from '../schema-parts.js'

/** What a file of a title is doing now; only a `free` one can be moved. */
export const MEDIA_FILE_STATES = ['free', 'playing', 'converting', 'incoming'] as const
export const MediaFileStateSchema = z.enum(MEDIA_FILE_STATES)
export type MediaFileState = z.infer<typeof MediaFileStateSchema>

/** Why one file of a request was left where it was. */
export const MEDIA_FILE_REFUSALS = [
  'playing',
  'converting',
  'incoming',
  'scanning',
  'changed',
  'missing',
  'unreadable',
  'not-a-file',
  'outside-library',
  'bin-unusable',
  'target-exists',
  'move-failed',
  /** The file is on another disk than its library folder. */
  'other-disk',
  /** A duplicate whose other copy is no longer there. */
  'last-copy',
  /** The title is being moved to another folder. */
  'moving',
] as const
export const MediaFileRefusalSchema = z.enum(MEDIA_FILE_REFUSALS)
export type MediaFileRefusal = z.infer<typeof MediaFileRefusalSchema>

export const MediaTitleFileSchema = z.object({
  id: NonEmptyString,
  name: z.string(),
  bytes: NonNegativeInt,
  /** `2160p`, `1080p`, ...; `null` when the file was not read. */
  quality: z.string().nullable(),
  codec: z.string().nullable(),
  container: z.string().nullable(),
  /** `null` for a film. */
  seasonNumber: z.number().int().nullable(),
  episodeNumbers: z.array(z.number().int()).readonly(),
  /** Another file holds the same episode (for a film: the same film). */
  duplicate: z.boolean(),
  state: MediaFileStateSchema,
})
export type MediaTitleFile = z.infer<typeof MediaTitleFileSchema>

export const MediaTitleFilesSchema = z.object({
  itemId: NonEmptyString,
  title: z.string(),
  kind: z.enum(['series', 'movie']),
  followed: z.boolean(),
  /** Another library manager also manages these folders. */
  sharedManager: z.boolean(),
  /** Display text only; `freeBytes` is `null` when it could not be measured. */
  folders: z.array(z.object({ path: z.string(), freeBytes: NonNegativeInt.nullable() })).readonly(),
  totalBytes: NonNegativeInt,
  fileCount: NonNegativeInt,
  seasons: z
    .array(
      z.object({
        seasonNumber: z.number().int().nullable(),
        bytes: NonNegativeInt,
        files: z.array(MediaTitleFileSchema).readonly(),
      }),
    )
    .readonly(),
  /** Subtitles, descriptions and pictures named after the videos; they go with them. */
  extras: z.object({ count: NonNegativeInt, bytes: NonNegativeInt }),
  keepDays: NonNegativeInt,
})
export type MediaTitleFiles = z.infer<typeof MediaTitleFilesSchema>

/**
 * Whether "do not fetch again" can be asked: `possible` for a followed film, or for a followed series
 * when every one of its video files is chosen; `not-needed` when nothing would be fetched again;
 * `unavailable` for part of a followed series, which has no way to drop single episodes, and while a
 * video file of the title is not found on disk.
 */
export const MediaStopFetchingSchema = z.enum(['possible', 'not-needed', 'unavailable'])
export type MediaStopFetching = z.infer<typeof MediaStopFetchingSchema>

export const MediaBinPreviewSchema = z.object({
  files: z
    .array(
      MediaTitleFileSchema.extend({
        extras: z.array(z.object({ name: z.string(), bytes: NonNegativeInt })).readonly(),
      }),
    )
    .readonly(),
  /** Videos and what goes with them. */
  totalBytes: NonNegativeInt,
  followed: z.boolean(),
  /** Aired episodes of a followed series that would have no file left. Empty for a film. */
  refetchedEpisodes: z
    .array(z.object({ seasonNumber: z.number().int(), episodeNumber: z.number().int() }))
    .readonly(),
  refetchedMovie: z.boolean(),
  stopFetching: MediaStopFetchingSchema,
  sharedManager: z.boolean(),
  keepDays: NonNegativeInt,
})
export type MediaBinPreview = z.infer<typeof MediaBinPreviewSchema>

export const MediaFileOutcomeSchema = z.object({
  id: NonEmptyString,
  name: z.string(),
  /** `null`: done. */
  refusal: MediaFileRefusalSchema.nullable(),
})
export type MediaFileOutcome = z.infer<typeof MediaFileOutcomeSchema>

export const MediaBinMoveSchema = z.object({
  entryId: z.string().nullable(),
  moved: NonNegativeInt,
  movedBytes: NonNegativeInt,
  results: z.array(MediaFileOutcomeSchema).readonly(),
  stoppedFetching: z.boolean(),
})
export type MediaBinMove = z.infer<typeof MediaBinMoveSchema>

export const MediaBinListSchema = z.object({
  keepDays: NonNegativeInt,
  totalBytes: NonNegativeInt,
  entries: z
    .array(
      z.object({
        id: NonEmptyString,
        itemId: z.string(),
        title: z.string(),
        kind: z.enum(['series', 'movie']),
        files: NonNegativeInt,
        bytes: NonNegativeInt,
        /** Ms since epoch; `null` when the stored date cannot be read, and then it never expires. */
        binnedAt: z.number().int().nullable(),
        /** Of the days the entry was promised when binned; a lower setting does not shorten them. */
        daysLeft: NonNegativeInt.nullable(),
        /** `not-configured`: its library folder is no longer in the settings; the files stay. */
        folder: z.enum(['configured', 'not-configured']),
      }),
    )
    .readonly(),
})
export type MediaBinList = z.infer<typeof MediaBinListSchema>

export const MediaBinRestoreSchema = z.object({
  restored: NonNegativeInt,
  results: z.array(MediaFileOutcomeSchema).readonly(),
})
export type MediaBinRestore = z.infer<typeof MediaBinRestoreSchema>

export const MediaBinEmptySchema = z.object({
  removed: NonNegativeInt,
  removedBytes: NonNegativeInt,
  /** Files that could not be deleted; they stay in the bin. */
  failed: NonNegativeInt,
})
export type MediaBinEmpty = z.infer<typeof MediaBinEmptySchema>

export const MediaFileHistorySchema = z
  .array(
    z.object({
      id: NonEmptyString,
      at: z.number().int(),
      userName: z.string().nullable(),
      operation: z.enum(['bin', 'restore', 'empty', 'expire', 'move', 'use-folder']),
      itemId: z.string().nullable(),
      title: z.string().nullable(),
      files: NonNegativeInt,
      bytes: NonNegativeInt,
      /** Files of a move that stayed where they were, or also where they were. */
      kept: NonNegativeInt,
    }),
  )
  .readonly()
export type MediaFileHistory = z.infer<typeof MediaFileHistorySchema>
export type MediaFileOperation = MediaFileHistory[number]['operation']

/** The days a file stays in the bin. */
export const MEDIA_BIN_KEEP_DAYS_DEFAULT = 30
export const MEDIA_BIN_KEEP_DAYS_MAX = 365
export const MediaBinKeepDaysSchema = z.number().int().min(1).max(MEDIA_BIN_KEEP_DAYS_MAX)

/** Why a title cannot be given another folder now; nothing was written. */
export const MEDIA_FOLDER_REFUSALS = [
  'unknown-folder',
  /** Not one visible folder name. */
  'bad-name',
  /** The folder is a link, or leads out of its library folder. */
  'outside-library',
  'not-a-folder',
  'unreadable',
  /** The catalogue takes this title's paths from another library manager. */
  'managed-elsewhere',
  'scanning',
  'playing',
  'converting',
  'incoming',
  /** None of the title's files was found in the folder. */
  'nothing-found',
  /** One move at a time. */
  'move-running',
  /** Every file is already there. */
  'nothing-to-move',
  'no-space',
  /** The free space could not be measured: not zero, and not enough. */
  'space-unreadable',
  /** The library folder is empty although the catalogue has files in it: its disk is not there. */
  'library-absent',
  /** Some files cannot be moved; each says why. */
  'files-refused',
] as const
export const MediaFolderRefusalSchema = z.enum(MEDIA_FOLDER_REFUSALS)
export type MediaFolderRefusal = z.infer<typeof MediaFolderRefusalSchema>

export const MediaMoveTargetsSchema = z.object({
  itemId: NonEmptyString,
  kind: z.enum(['series', 'movie']),
  /** Display text only: where the title's files are. */
  from: z.array(z.string()).readonly(),
  suggestedName: z.string(),
  /** The library folders of this kind. `id` is what the other methods take. */
  folders: z
    .array(
      z.object({
        id: NonEmptyString,
        path: z.string(),
        freeBytes: NonNegativeInt.nullable(),
        /** The title's files are on this disk. */
        sameDisk: z.boolean(),
        /** The title's folder is in this library folder now. */
        current: z.boolean(),
        /** The folders it holds, to pick from. */
        existing: z.array(z.string()).readonly(),
      }),
    )
    .readonly(),
})
export type MediaMoveTargets = z.infer<typeof MediaMoveTargetsSchema>

/** One folder of one library folder: an id from `listMoveTargets` and a single folder name. */
export const MediaTargetSchema = z.object({
  itemId: NonEmptyString,
  folderId: NonEmptyString,
  folderName: NonEmptyString,
})

export const MediaUseFolderPreviewSchema = z.object({
  from: z.array(z.string()).readonly(),
  to: z.string().nullable(),
  found: NonNegativeInt,
  total: NonNegativeInt,
  missing: z
    .array(
      z.object({
        seasonNumber: z.number().int().nullable(),
        episodeNumber: z.number().int().nullable(),
        name: z.string(),
      }),
    )
    .readonly(),
  /** Resume points and list entries of the folder's own catalogue entries with no title to go to. */
  historyLost: NonNegativeInt,
  /** `null`: it can be applied. */
  refusal: MediaFolderRefusalSchema.nullable(),
})
export type MediaUseFolderPreview = z.infer<typeof MediaUseFolderPreviewSchema>

export const MediaUseFolderSchema = z.object({
  /** Files the library now looks for in the folder. */
  changed: NonNegativeInt,
  found: NonNegativeInt,
  total: NonNegativeInt,
  historyLost: NonNegativeInt,
  refusal: MediaFolderRefusalSchema.nullable(),
})
export type MediaUseFolder = z.infer<typeof MediaUseFolderSchema>

/** Why one file forbids a move: as for the bin, or it is reached by a second path inside the title. */
export const MEDIA_MOVE_FILE_REFUSALS = [...MEDIA_FILE_REFUSALS, 'linked'] as const
export const MediaMoveFileRefusalSchema = z.enum(MEDIA_MOVE_FILE_REFUSALS)
export type MediaMoveFileRefusal = z.infer<typeof MediaMoveFileRefusalSchema>

export const MediaMovePreviewSchema = z.object({
  from: z.array(z.string()).readonly(),
  to: z.string().nullable(),
  videos: NonNegativeInt,
  otherFiles: NonNegativeInt,
  totalBytes: NonNegativeInt,
  /** What is copied to another disk; 0 on the same disk. */
  copyBytes: NonNegativeInt,
  sameDisk: z.boolean(),
  freeBytesAfter: NonNegativeInt.nullable(),
  sharedManager: z.boolean(),
  refused: z.array(z.object({ name: z.string(), refusal: MediaMoveFileRefusalSchema })).readonly(),
  /** Names already at the new place. */
  present: z.array(z.string()).readonly(),
  /**
   * The library folder shows nothing and the catalogue has nothing there: a folder never used, or
   * the mount point of a disk that is not there. Ask before moving into it.
   */
  emptyLibrary: z.boolean(),
  /** `null`: it can be started. */
  refusal: MediaFolderRefusalSchema.nullable(),
})
export type MediaMovePreview = z.infer<typeof MediaMovePreviewSchema>

export const MediaMoveStartSchema = z.object({
  /** `null`: refused, and nothing was written. */
  operationId: z.string().nullable(),
  refusal: MediaFolderRefusalSchema.nullable(),
})
export type MediaMoveStart = z.infer<typeof MediaMoveStartSchema>

export const MEDIA_MOVE_REASONS = [
  ...MEDIA_MOVE_FILE_REFUSALS,
  'no-space',
  'space-unreadable',
  'copy-failed',
  'check-failed',
  'write-failed',
  'stopped',
  /** The process stopped while copying; the originals were not touched. */
  'interrupted',
  /** Done, with some files left where they were. */
  'some-kept',
  /** The destination's disk is not there, or is not the one the move started on. */
  'library-absent',
  /** The new file is in use; the original could not be removed and stays, out of the catalogue. */
  'original-not-removed',
  /** An administrator ended a last step that was not advancing: nothing was deleted. */
  'ended',
] as const
export const MediaMoveReasonSchema = z.enum(MEDIA_MOVE_REASONS)
export type MediaMoveReason = z.infer<typeof MediaMoveReasonSchema>

export const MediaMoveStatusSchema = z.object({
  operationId: NonEmptyString,
  /** The caller started it, and is the one told when it ends. */
  startedByYou: z.boolean(),
  itemId: z.string(),
  title: z.string(),
  state: z.enum(['running', 'done', 'stopped', 'failed', 'interrupted']),
  /** `null` once over. A last step left pending is still `remove`, with its `reason`. */
  step: z.enum(['copy', 'check', 'remove']).nullable(),
  /**
   * While copying and checking: files copied. In the last step, waiting included, and after: files
   * moved.
   */
  filesDone: NonNegativeInt,
  filesTotal: NonNegativeInt,
  filesKept: NonNegativeInt,
  /** Of what is copied; both 0 on the same disk. */
  bytesDone: NonNegativeInt,
  bytesTotal: NonNegativeInt,
  currentFile: z.string().nullable(),
  /** `null` when it cannot be told. */
  secondsLeft: NonNegativeInt.nullable(),
  /** The last step is waiting for a play to end. */
  waitingForPlayback: z.boolean(),
  /**
   * While copying, which `stopMove` undoes; and during a last step that is not advancing, which
   * `stopMove` ends where it is, deleting nothing.
   */
  canStop: z.boolean(),
  reason: MediaMoveReasonSchema.nullable(),
  /** Files that stayed where they were, or also where they were, with why. The first fifty. */
  keptFiles: z.array(z.object({ name: z.string(), reason: MediaMoveReasonSchema })).readonly(),
})
export type MediaMoveStatus = z.infer<typeof MediaMoveStatusSchema>
