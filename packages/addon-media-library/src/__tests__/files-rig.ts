/** A library in a real temporary folder, scanned by the real scanner into the real store. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CapCaller, FollowEpisode, Followed } from '@dominevo/types'
import { FileActivity } from '../files/activity.js'
import { type BinDisk, binDisk, relocationDisk, type RelocationDisk } from '../files/disk.js'
import type { BinDeps } from '../files/context.js'
import type { EndedMove } from '../files/move-notice.js'
import { createMediaFiles, type MediaFileService } from '../files/provider.js'
import { walkFolder } from '../folder-walker.js'
import { LibraryStore } from '../library-store.js'
import type { LibraryDb } from '../db.js'
import type { ItemRow } from '../rows.js'
import { ScanController } from '../scan-controller.js'
import { type AppearedFile, type ScanDeps, scanLibrary } from '../scanner.js'
import { MediaLibrarySettingsSchema, resolveSources } from '../settings.js'
import {
  openRealDb,
  type RealDb,
  type RecordingAudit,
  type RecordingLogger,
  recordingAudit,
  recordingLogger,
} from './helpers.js'

export const ADMIN: CapCaller = { userId: 'admin', isAdmin: true, interactive: true }
export const DAY = 24 * 60 * 60 * 1000
const OLD = new Date('2020-01-01T00:00:00Z')

export const EPISODE_1 = 'Show (2020)/Season 01/Show S01E01.mkv'
export const EPISODE_2 = 'Show (2020)/Season 01/Show S01E02.mkv'
export const SUBTITLE_1 = 'Show (2020)/Season 01/Show S01E01.en.srt'
export const PICTURE_1 = 'Show (2020)/Season 01/Show S01E01-thumb.jpg'
export const SHOW_POSTER = 'Show (2020)/poster.jpg'
export const FILM = 'Film (2019)/Film (2019).mkv'

export interface FilesRig {
  readonly real: RealDb
  readonly store: LibraryStore
  readonly root: string
  readonly outside: string
  /** A second library folder; in `settings.roots` only when a spec puts it there. */
  readonly second: string
  readonly logger: RecordingLogger
  readonly audit: RecordingAudit
  readonly activity: FileActivity
  readonly unfollowed: string[]
  readonly rescans: { count: number }
  /** `roots`: the folder roots; `managerPath`: where an external library manager is mounted. */
  readonly settings: {
    keepDays: number | Error
    scanning: boolean
    roots: string[] | null
    videoRoots: string[]
    managerPath: string | null
  }
  readonly follows: { listed: Followed[]; episodes: FollowEpisode[] }
  readonly clock: { offset: number }
  /** The notifications of ended moves the service asked for, and what the send door answers. */
  readonly notices: { readonly told: EndedMove[]; answer: 'done' | 'later' }
  /** A file service over the same disk and store, as a restarted process would build it. */
  service(
    disk?: BinDisk,
    relocation?: RelocationDisk,
    db?: LibraryDb,
    scans?: Pick<BinDeps, 'rescan' | 'holdScans'>,
  ): MediaFileService
  /** The controller the addon runs its scans with, over the same library. */
  scanController(): ScanController
  /** Scans a move held back. */
  readonly holds: { taken: number; released: number }
  /** What happens while a move waits for a file to be free. */
  onWait: () => Promise<void>
  writeAt(file: string, content: string): void
  path(relative: string): string
  has(relative: string): boolean
  write(relative: string, content?: string): void
  scan(): Promise<readonly AppearedFile[]>
  item(kind: 'series' | 'movie' | 'episode', episode?: number): Promise<ItemRow>
  fileIds(itemId: string): Promise<ReadonlyMap<string, string>>
  /** A second catalogue row of the same film or episode, holding `filePath`. */
  addRow(item: ItemRow, filePath: string): Promise<void>
  /** Follows the series of the library, every episode aired. */
  followSeries(): Promise<ItemRow>
  /** One expiry pass a day, `count` days in a row. */
  days(count: number): Promise<void>
  close(): void
}

export async function filesRig(): Promise<FilesRig> {
  const real = await openRealDb()
  const logger = recordingLogger()
  const audit = recordingAudit()
  const store = new LibraryStore(real.db, logger)
  await store.init()
  const base = mkdtempSync(join(tmpdir(), 'dominevo-media-files-'))
  const root = join(base, 'library')
  const outside = join(base, 'outside')
  mkdirSync(root, { recursive: true })
  mkdirSync(outside, { recursive: true })
  const second = join(base, 'second')
  mkdirSync(second, { recursive: true })
  const activity = new FileActivity(() => Date.now())
  const unfollowed: string[] = []
  const rescans = { count: 0 }
  const settings: FilesRig['settings'] = {
    keepDays: 30,
    scanning: false,
    roots: null,
    videoRoots: [],
    managerPath: null,
  }
  const folderRoots = (): string[] => settings.roots ?? [root]
  /** Where a catalogued file may live, as the addon answers it. */
  const allRoots = async (): Promise<readonly string[]> => [
    ...folderRoots(),
    ...settings.videoRoots,
    ...(settings.managerPath === null ? [] : [settings.managerPath]),
  ]
  const follows: FilesRig['follows'] = { listed: [], episodes: [] }
  const clock = { offset: 0 }
  const notices: FilesRig['notices'] = { told: [], answer: 'done' }
  const holds = { taken: 0, released: 0 }
  const waiting: { run: () => Promise<void> } = { run: async () => {} }

  const path = (relative: string): string => join(root, relative)
  const write = (relative: string, content = relative): void => {
    mkdirSync(dirname(path(relative)), { recursive: true })
    writeFileSync(path(relative), content)
    utimesSync(path(relative), OLD, OLD)
  }
  for (const file of [EPISODE_1, EPISODE_2, SUBTITLE_1, PICTURE_1, SHOW_POSTER, FILM]) write(file)

  const scanDeps = (appeared: AppearedFile[]): ScanDeps => ({
    db: real.db,
    logger,
    arrFetch: async () => [],
    walk: walkFolder,
    stat: async (file) => {
      try {
        const found = await stat(file)
        return found.isFile() ? { size: found.size, mtimeMs: Math.floor(found.mtimeMs) } : null
      } catch {
        return null
      }
    },
    probe: async () => ({ container: 'mkv', durationMs: 60_000, streams: [], chapters: [] }),
    now: () => Date.now(),
    onFilesAppeared: (files) => appeared.push(...files),
  })
  const sources = () =>
    resolveSources(
      MediaLibrarySettingsSchema.parse({
        folderRoots: folderRoots().join('\n'),
        videoRoots: settings.videoRoots.join('\n'),
        seriesPathTo: settings.managerPath ?? '',
      }),
    )

  const scan = async (): Promise<readonly AppearedFile[]> => {
    const appeared: AppearedFile[] = []
    await scanLibrary(scanDeps(appeared), sources())
    return appeared
  }

  const service = (
    disk: BinDisk = binDisk,
    relocation: RelocationDisk = relocationDisk,
    db: LibraryDb = real.db,
    scans?: Pick<BinDeps, 'rescan' | 'holdScans'>,
  ): MediaFileService =>
    createMediaFiles({
      db,
      logger,
      audit,
      now: () => Date.now() + clock.offset,
      roots: allRoots,
      sources: async () => sources(),
      keepDays: async () => {
        if (settings.keepDays instanceof Error) throw settings.keepDays
        return settings.keepDays
      },
      setKeepDays: async (days) => {
        settings.keepDays = days
      },
      isScanning: () => settings.scanning,
      rescan: () => {
        rescans.count += 1
      },
      activity,
      disk,
      relocation,
      holdScans: async () => {
        holds.taken += 1
        let held = true
        return () => {
          if (held) holds.released += 1
          held = false
        }
      },
      wait: () => waiting.run(),
      ...scans,
      item: (userId, itemId) => store.itemRow(userId, itemId),
      follows: {
        listFollowed: async () => follows.listed,
        followEpisodes: async () => follows.episodes,
        unfollow: async (id) => {
          unfollowed.push(id)
          return { removed: true }
        },
      },
      users: async () => [{ id: 'admin', username: 'ada' }],
      tellMoveEnded: async (ended) => {
        notices.told.push(ended)
        return notices.answer
      },
    })

  const item: FilesRig['item'] = async (kind, episode) => {
    const rows = await store.queryItems({ where: { kind } })
    const found = rows.find((row) => episode === undefined || row.episodeNumber === episode)
    if (found === undefined) throw new Error(`no ${kind} in the library`)
    return found
  }

  const addRow: FilesRig['addRow'] = async (held, filePath) => {
    const [row] = await real.db.query('media-library:items', { where: { id: held.id } })
    const [indexed] = await real.db.query('media-library:files', {
      where: { path: held.filePath ?? '' },
    })
    const found = await stat(filePath)
    await real.db.upsertMany(
      'media-library:items',
      ['id'],
      [
        { ...row, tmdbId: 7 },
        { ...row, id: `copy-${held.id}`, tmdbId: 7, filePath },
      ],
    )
    await real.db.upsertMany(
      'media-library:files',
      ['path'],
      [{ ...indexed, path: filePath, sizeBytes: found.size, mtimeMs: Math.floor(found.mtimeMs) }],
    )
  }

  const followSeries: FilesRig['followSeries'] = async () => {
    const series = await item('series')
    follows.listed = [
      {
        kind: 'series',
        id: series.id,
        tmdbId: 7,
        title: 'Show',
        year: 2020,
        fromSeason: 1,
        createdAt: 1,
        libraryItemId: series.id,
        airedCount: 2,
        missingCount: 0,
        nextAirDate: null,
        catalogRefreshedAt: null,
        ended: null,
      },
    ]
    follows.episodes = [1, 2].map((episode) => ({
      season: 1,
      episode,
      absolute: episode,
      title: null,
      airDate: '2020-01-01',
      hasFile: true,
    }))
    return series
  }

  await scan()
  return {
    addRow,
    followSeries,
    days: async (count) => {
      for (let day = 0; day < count; day += 1) {
        clock.offset += DAY
        await service().expire()
      }
    },
    real,
    store,
    root,
    outside,
    second,
    logger,
    audit,
    activity,
    unfollowed,
    rescans,
    settings,
    follows,
    clock,
    notices,
    service,
    scanController: () => new ScanController(scanDeps([]), async () => sources(), logger),
    path,
    has: (relative) => existsSync(path(relative)),
    write,
    writeAt: (file, content) => {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, content)
    },
    holds,
    get onWait() {
      return waiting.run
    },
    set onWait(run) {
      waiting.run = run
    },
    scan,
    item,
    fileIds: async (itemId) => {
      const title = await service().provider.getTitleFiles({ itemId, caller: ADMIN })
      return new Map(
        title.seasons.flatMap((season) => season.files.map((file) => [file.name, file.id])),
      )
    },
    close: () => {
      real.close()
      rmSync(base, { recursive: true, force: true })
    },
  }
}
