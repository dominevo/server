/** The files of one film or series, as the index and the disk have them now. */
import { lstat, realpath, stat, statfs } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type { IScopedLogger, MediaFileState, MediaTitleFile } from '@dominevo/types'
import { type LibraryDb, parseRows, queryAll, queryAllIn } from '../db.js'
import { episodeRangeOf, hashKey } from '../naming.js'
import { PROGRESS_PLAYING_WINDOW_MS } from '../progress-cadence.js'
import {
  FILES,
  type FileRow,
  FileRowSchema,
  FOLDER_PINS,
  FolderPinRowSchema,
  ITEMS,
  type ItemRow,
  ItemRowSchema,
  PROGRESS,
  ProgressRowSchema,
} from '../rows.js'
import { seriesDirOf } from '../sidecars.js'
import type { FileActivity } from './activity.js'
import { type Companion, companionsIn } from './companions.js'
import type { KnownVersion } from './disk.js'

/** A file written this recently is still arriving. */
export const INCOMING_WINDOW_MS = 2 * 60_000

export interface TitleVideo {
  readonly path: string
  /** Disk and inode: two paths with the same one are one file. */
  readonly identity: string
  /** Other catalogue paths that lead to this file. */
  readonly aliases: readonly string[]
  readonly itemIds: readonly string[]
  /** As the disk says now. */
  readonly mtimeMs: number
  /** What the index says; `null` for a file it has not read. */
  readonly indexed: KnownVersion | null
  readonly file: MediaTitleFile
}

export interface Title {
  readonly item: ItemRow
  readonly kind: 'series' | 'movie'
  /** The item rows that hold the files: episodes, or the copies of the film. */
  readonly rows: readonly ItemRow[]
  readonly videos: readonly TitleVideo[]
  readonly companions: readonly Companion[]
  readonly folders: readonly string[]
  /** Indexed video files that were not found on disk, absent or unreadable. */
  readonly unreached: number
  readonly sharedManager: boolean
}

export interface TitleDeps {
  readonly db: LibraryDb
  readonly activity: FileActivity
  readonly now: () => number
  readonly invalid: (message: string) => void
  readonly logger: IScopedLogger
}

export const fileIdOf = (path: string): string => `f_${hashKey(path)}`

async function rowsOf(deps: TitleDeps, item: ItemRow): Promise<readonly ItemRow[]> {
  if (item.kind === 'series') {
    const where = { parentId: item.id, kind: 'episode' }
    return parseRows(ItemRowSchema, await queryAll(deps.db, ITEMS, 'id', { where }), deps.invalid)
  }
  if (item.tmdbId === null) return [item]
  const where = { tmdbId: item.tmdbId, kind: 'movie' }
  return parseRows(ItemRowSchema, await queryAll(deps.db, ITEMS, 'id', { where }), deps.invalid)
}

function qualityOf(row: FileRow | undefined): string | null {
  const picture = row?.streams.find((stream) => stream.kind === 'video')
  const width = picture?.width ?? 0
  const height = picture?.height ?? 0
  if (width >= 3200 || height >= 2000) return '2160p'
  if (width >= 1800 || height >= 1000) return '1080p'
  if (width >= 1200 || height >= 700) return '720p'
  return height > 0 ? `${height}p` : null
}

function episodesOf(row: ItemRow, path: string): readonly number[] {
  if (row.episodeNumber === null) return []
  const range = episodeRangeOf(basename(path))
  return range[0] === row.episodeNumber ? range : [row.episodeNumber]
}

/** Items of which a device said, a moment ago, that it is playing them. */
async function playingNow(deps: TitleDeps, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const rows = parseRows(
    ProgressRowSchema,
    await queryAllIn(deps.db, PROGRESS, 'userId', 'itemId', ids),
    deps.invalid,
  )
  const since = deps.now() - PROGRESS_PLAYING_WINDOW_MS
  return new Set(
    rows
      .filter(
        (row) =>
          typeof row.deviceId === 'string' &&
          row.playing !== false &&
          (row.receivedAt ?? 0) >= since,
      )
      .map((row) => row.itemId),
  )
}

/** Asked again just before a file moves: what was free a moment ago may be playing now. */
export async function stateOf(
  deps: TitleDeps,
  itemIds: readonly string[],
  mtimeMs: number,
): Promise<MediaFileState> {
  if (itemIds.some((id) => deps.activity.isConverting(id))) return 'converting'
  if (itemIds.some((id) => deps.activity.isReading(id))) return 'playing'
  const playing = await playingNow(deps, itemIds)
  if (itemIds.some((id) => playing.has(id))) return 'playing'
  return Math.abs(deps.now() - mtimeMs) < INCOMING_WINDOW_MS ? 'incoming' : 'free'
}

async function sharedManagerOf(
  deps: TitleDeps,
  rows: readonly ItemRow[],
  paths: readonly string[],
): Promise<boolean> {
  if (rows.some((row) => row.sourceId.startsWith('arr-'))) return true
  const pins = parseRows(
    FolderPinRowSchema,
    await queryAll(deps.db, FOLDER_PINS, 'path', { where: { source: 'arr' } }),
    deps.invalid,
  )
  return pins.some((pin) =>
    paths.some((path) => path === pin.path || path.startsWith(`${pin.path}/`)),
  )
}

interface DiskVideo {
  readonly path: string
  readonly identity: string
  readonly aliases: readonly string[]
  readonly rows: readonly ItemRow[]
  readonly sizeBytes: number
  readonly mtimeMs: number
}

interface Found {
  readonly path: string
  readonly identity: string
  /** 0 for the file's own path, higher for one that goes through a link. */
  readonly indirection: number
  readonly rows: readonly ItemRow[]
  readonly sizeBytes: number
  readonly mtimeMs: number
}

async function found(path: string, rows: readonly ItemRow[]): Promise<Found> {
  const own = await lstat(path)
  const target = own.isSymbolicLink() ? await stat(path) : own
  const real = await realpath(path)
  return {
    path,
    identity: `${target.dev}:${target.ino}`,
    indirection: own.isSymbolicLink() ? 2 : real === path ? 0 : 1,
    rows,
    sizeBytes: own.size,
    mtimeMs: Math.floor(own.mtimeMs),
  }
}

/** Whether `path` still leads to a regular file that is not the one of `identity`. */
export async function isOtherCopy(path: string, identity: string): Promise<boolean> {
  try {
    const own = await lstat(path)
    return own.isFile() && `${own.dev}:${own.ino}` !== identity
  } catch {
    return false
  }
}

/**
 * One entry per file that is on disk: a file that holds two episodes has two rows, and one reached by
 * two paths is still one file.
 */
async function onDisk(
  rows: readonly ItemRow[],
): Promise<{ readonly videos: readonly DiskVideo[]; readonly unreached: readonly string[] }> {
  const byPath = new Map<string, ItemRow[]>()
  for (const row of rows) {
    if (row.filePath === null) continue
    byPath.set(row.filePath, [...(byPath.get(row.filePath) ?? []), row])
  }
  const byFile = new Map<string, Found[]>()
  const unreached: string[] = []
  for (const [path, held] of byPath) {
    try {
      const file = await found(path, held)
      byFile.set(file.identity, [...(byFile.get(file.identity) ?? []), file])
    } catch {
      unreached.push(path)
    }
  }
  const videos = [...byFile.values()].flatMap((paths) => {
    const [first, ...others] = paths.toSorted(
      (a, b) => a.indirection - b.indirection || a.path.localeCompare(b.path),
    )
    if (first === undefined) return []
    return [
      {
        path: first.path,
        identity: first.identity,
        aliases: others.map((other) => other.path),
        rows: paths.flatMap((entry) => entry.rows),
        sizeBytes: first.sizeBytes,
        mtimeMs: first.mtimeMs,
      },
    ]
  })
  return { videos: videos.toSorted((a, b) => a.path.localeCompare(b.path)), unreached }
}

/** Said once per reading of a title; the paths only at debug. */
function sayDropped(
  deps: TitleDeps,
  itemId: string,
  message: string,
  paths: readonly string[],
): void {
  if (paths.length === 0) return
  deps.logger.warn(message, { tags: { itemId }, meta: { count: paths.length } })
  deps.logger.debug(message, { tags: { itemId }, meta: { paths } })
}

export async function readTitle(deps: TitleDeps, item: ItemRow): Promise<Title> {
  const kind = item.kind === 'series' ? 'series' : 'movie'
  const rows = await rowsOf(deps, item)
  const { videos: disk, unreached } = await onDisk(rows)
  sayDropped(deps, item.id, 'files of a title not found on disk', unreached)
  const paths = disk.map((video) => video.path)
  const indexed = new Map(
    parseRows(
      FileRowSchema,
      await queryAllIn(deps.db, FILES, 'path', 'path', paths),
      deps.invalid,
    ).map((row) => [row.path, row]),
  )
  const videos: TitleVideo[] = []
  for (const video of disk) {
    const index = indexed.get(video.path)
    const first = video.rows[0]
    const itemIds = video.rows.map((row) => row.id)
    const episodeNumbers = [
      ...new Set(video.rows.flatMap((row) => episodesOf(row, video.path))),
    ].toSorted((a, b) => a - b)
    videos.push({
      path: video.path,
      identity: video.identity,
      aliases: video.aliases,
      itemIds,
      mtimeMs: video.mtimeMs,
      indexed: index === undefined ? null : { sizeBytes: index.sizeBytes, mtimeMs: index.mtimeMs },
      file: {
        id: fileIdOf(video.path),
        name: basename(video.path),
        bytes: video.sizeBytes,
        quality: qualityOf(index),
        codec: index?.streams.find((stream) => stream.kind === 'video')?.codec ?? null,
        container: index?.container ?? null,
        seasonNumber: kind === 'series' ? (first?.seasonNumber ?? null) : null,
        episodeNumbers: kind === 'series' ? episodeNumbers : [],
        duplicate: false,
        state: await stateOf(deps, itemIds, video.mtimeMs),
      },
    })
  }
  const folders = [...new Set(paths.map((path) => dirname(path)))]
  const listed = await Promise.all(
    folders.map(async (folder) => ({ folder, entries: await companionsIn(folder) })),
  )
  sayDropped(
    deps,
    item.id,
    'folders of a title that cannot be listed',
    listed.flatMap(({ folder, entries }) => (entries === null ? [folder] : [])),
  )
  const companions = listed.flatMap(({ entries }) => entries ?? [])
  const owned = new Set(paths)
  return {
    item,
    kind,
    rows,
    videos: markDuplicates(kind, videos),
    companions: companions.filter((entry) => entry.videos.some((video) => owned.has(video))),
    folders: [...new Set(paths.map((p) => (kind === 'series' ? seriesDirOf(p) : dirname(p))))],
    unreached: unreached.length,
    sharedManager: await sharedManagerOf(deps, rows, paths),
  }
}

/** A `season:episode` key for each episode a file holds; a film file holds the film. */
export function episodeKeysOf(file: MediaTitleFile): readonly string[] {
  return file.episodeNumbers.map((episode) => `${file.seasonNumber}:${episode}`)
}

function markDuplicates(kind: Title['kind'], videos: readonly TitleVideo[]): TitleVideo[] {
  const holders = new Map<string, number>()
  for (const video of videos) {
    for (const key of episodeKeysOf(video.file)) holders.set(key, (holders.get(key) ?? 0) + 1)
  }
  return videos.map((video) => ({
    ...video,
    file: {
      ...video.file,
      duplicate:
        kind === 'movie'
          ? videos.length > 1
          : episodeKeysOf(video.file).some((key) => (holders.get(key) ?? 0) > 1),
    },
  }))
}

/** Free bytes of the disk that holds `path`; `null` when it cannot be measured. */
export async function freeBytesOf(path: string): Promise<number | null> {
  try {
    const found = await statfs(path)
    return found.bavail * found.bsize
  } catch {
    return null
  }
}

/** The companions that move with these videos: all the videos they are named after are chosen. */
export function companionsWith(title: Title, paths: ReadonlySet<string>): readonly Companion[] {
  return title.companions.filter((entry) => entry.videos.every((video) => paths.has(video)))
}
