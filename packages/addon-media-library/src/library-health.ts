/**
 * Whether what the library is made of can be read NOW: the apps it takes its catalogue from, its
 * folders, and the room on their disks. Looked at when somebody is about to be told.
 *
 * An empty folder is a problem only when it had something in it on what may be ANOTHER disk: which disk
 * each folder was last seen on, with something in it, is kept. One emptied on its own disk is not.
 */
import { opendir, stat, statfs } from 'node:fs/promises'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import type { ArrFetch } from './arr-client.js'
import {
  type LibraryDisk,
  type LibraryProblem,
  type ScanReading,
  ScanReadingSchema,
  type ScanSource,
  type TitlesBlock,
} from './library-problems.js'
import type { ScanReason, ScanReport } from './scan-controller.js'
import type { ArrSourceSettings, ResolvedSources } from './settings.js'

/** Where the addon keeps which disk each folder was on. */
export const FILLED_FOLDERS_KEY = 'mediaFilledFolders'
/** A disk of the network may never answer. */
const LOOK_LIMIT_MS = 15_000
/** How much the size of one disk may move: some count the free room of a pool in it. */
const SAME_SIZE = 0.05
/** After this long an empty folder is taken as it is: it does not keep "missing" from being told. */
const EMPTY_BLOCKS_MS = 6 * 86_400_000
/** A scan that could not read everything is not the last word for longer, also where no timer rescans. */
const RETRY_SCAN_MS = 6 * 60 * 60_000

export interface LibraryHealth {
  readonly problems: readonly LibraryProblem[]
  /** Without a disk whose room could not be measured: that is not "full". */
  readonly disks: readonly LibraryDisk[]
  /** Folders that were not looked at: whether they can be read is not known. */
  readonly unknown: readonly string[]
  /** What keeps what is missing from being known; `null`: it is known. */
  readonly titlesBlock: TitlesBlock | null
  /** The block is what one scan alone could not read: the next one may. */
  readonly isScanHiccup: boolean
}

export interface FolderLook {
  readonly isEmpty: boolean
  /** The same for two folders of one disk; another one after a restart, for some disks. */
  readonly device: number
  /** `null`: it could not be measured. */
  readonly room: Pick<LibraryDisk, 'freeBytes' | 'totalBytes'> | null
}

const FilledFolderSchema = z.object({
  /** The disk it was on when something was last seen in it. */
  disk: z.object({ device: z.number(), totalBytes: z.number().nullable() }).optional(),
  /** Since when it is empty on what may be another disk. */
  emptySince: z.number().optional(),
  /** Its titles may be out of the library until a scan: `null` while it is away, then since when it is back. */
  back: z.number().nullable().optional(),
})
type FilledFolder = z.infer<typeof FilledFolderSchema>

const LastScanSchema = ScanReadingSchema.extend({
  startedAt: z.number(),
  /** The scan before could not read the same. */
  isRepeated: z.boolean(),
  /** The folder it could not read, inside one of the library, still could not be when last looked at. */
  isDirAway: z.boolean(),
})
type LastScan = z.infer<typeof LastScanSchema>

export const FilledFoldersSchema = z.object({
  folders: z.record(z.string(), FilledFolderSchema),
  /** What the last scan could read; `null`: none ended yet. */
  lastScan: LastScanSchema.nullable(),
})
export type FilledFolders = z.infer<typeof FilledFoldersSchema>

export const NO_FILLED_FOLDERS: FilledFolders = { folders: {}, lastScan: null }

export interface FilledFoldersState {
  readonly get: () => Promise<FilledFolders>
  readonly set: (folders: FilledFolders) => Promise<unknown>
}

type HealthSources = Pick<ResolvedSources, 'series' | 'movies' | 'folderRoots' | 'videoRoots'>

export interface LibraryHealthDeps {
  /** The ones that are on. */
  readonly sources: () => Promise<HealthSources>
  readonly arrFetch: ArrFetch
  /** A throw: the folder cannot be read. */
  readonly look: (root: string) => Promise<FolderLook>
  readonly filled: FilledFoldersState
  /** Asks for a scan. */
  readonly rescan: (reason: Extract<ScanReason, 'folder-back' | 'retry'>) => void
  readonly now: () => number
  readonly logger: IScopedLogger
  /** Rejects after the limit; the spec's own clock. */
  readonly limit?: <T>(work: Promise<T>) => Promise<T>
}

type FolderState =
  | { readonly kind: 'read'; readonly look: FolderLook }
  | { readonly kind: 'problem'; readonly why: 'unreadable' | 'gone' | 'empty' }
  | { readonly kind: 'unknown' }

/** `titles`: walked by the scan for series and movies. That of an app is not walked: the app names its files. */
type FolderUse = 'titles' | 'videos' | 'app'
/** Folders whose looks wait for each other. */
type LookLane = 'titles' | 'other'

type ScanDone = Omit<ScanReport, 'inserted'>

interface FolderRef {
  readonly root: string
  readonly use: FolderUse
}

interface Folder extends FolderRef {
  readonly state: FolderState
  readonly kept: FilledFolder
}

function distinct(roots: readonly string[]): readonly string[] {
  return [...new Set(roots.map((root) => root.trim()))].filter((root) => root !== '').toSorted()
}

/** Every folder the library reads now, those of the titles first; that of a source that is off is not one. */
function foldersOf({
  series,
  movies,
  folderRoots,
  videoRoots = [],
}: HealthSources): readonly FolderRef[] {
  const mapped = [series, movies].map((source) => source?.pathTo || source?.pathFrom || '')
  // One in both lists is walked as videos.
  const videos = distinct(videoRoots)
  const titles = distinct(folderRoots).filter((root) => !videos.includes(root))
  const useOf = (root: string): FolderUse => (videos.includes(root) ? 'videos' : 'app')
  const others = distinct([...mapped, ...videos]).filter((root) => !titles.includes(root))
  return [
    ...titles.map((root): FolderRef => ({ root, use: 'titles' })),
    ...others.map((root): FolderRef => ({ root, use: useOf(root) })),
  ]
}

async function hasEntry(root: string): Promise<boolean> {
  for await (const entry of await opendir(root)) if (!entry.name.startsWith('.')) return true
  return false
}

/** One folder as the file system answers. */
export async function lookAtFolder(root: string): Promise<FolderLook> {
  const isEmpty = !(await hasEntry(root))
  const { dev: device } = await stat(root)
  const room = await statfs(root).then(
    ({ bavail, blocks, bsize }) =>
      blocks > 0 ? { freeBytes: bavail * bsize, totalBytes: blocks * bsize } : null,
    () => null,
  )
  return { isEmpty, device, room }
}

function withinLimit<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer in time')), LOOK_LIMIT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** An empty folder against the disk it was filled on. A number may change at a restart: then it is not certain. */
function emptyOn(
  { device, totalBytes }: NonNullable<FilledFolder['disk']>,
  look: FolderLook,
): 'same' | 'gone' | 'empty' {
  if (totalBytes !== null && look.room !== null) {
    const moved = Math.abs(totalBytes - look.room.totalBytes)
    if (moved > SAME_SIZE * Math.max(totalBytes, look.room.totalBytes)) return 'gone'
  }
  return device === look.device ? 'same' : 'empty'
}

const SOURCE_BLOCKS: Readonly<Record<ScanSource, TitlesBlock['why']>> = {
  series: 'seriesUnread',
  movies: 'moviesUnread',
  metadata: 'titlesUnnamed',
}

/** What a scan did not read, of what may hold a title: the folders first, then a source that is still on. */
function scanBlockOf(scan: ScanReading | null, sources: HealthSources): TitlesBlock | null {
  if (scan === null) return null
  if (scan.folders.kind === 'failed') return { root: null, why: 'failed' }
  const hasTitles = foldersOf(sources).some(({ use }) => use === 'titles')
  if (scan.folders.kind === 'unread' && hasTitles) {
    return { root: scan.folders.root, why: 'unwalked' }
  }
  const source = scan.unread.find((name) => name === 'metadata' || sources[name] !== null)
  return source === undefined ? null : { root: null, why: SOURCE_BLOCKS[source] }
}

/** The scan as it is kept. Only one that was not asked for by a folder can say that the trouble stays. */
function lastScanOf(
  { startedAt, reason, folders, unread }: ScanDone,
  before: LastScan | null,
  sources: HealthSources,
): LastScan {
  const block = scanBlockOf({ folders, unread }, sources)
  const last = scanBlockOf(before, sources)
  const isSame = block !== null && block.why === last?.why && block.root === last.root
  const isRepeated = isSame && (before?.isRepeated === true || reason !== 'folder-back')
  return { startedAt, folders, unread, isRepeated, isDirAway: false }
}

/**
 * What keeps the titles from being known: a folder that is away now, before what the last scan could not
 * read (one folder stops the reading of them all), before a folder that is back.
 */
function titlesBlockOf(
  folders: readonly Folder[],
  scanBlock: TitlesBlock | null,
  nowMs: number,
): TitlesBlock | null {
  const titles = folders.filter(({ use }) => use === 'titles')
  for (const { root, state, kept } of titles) {
    if (state.kind !== 'problem') continue
    if (state.why !== 'empty') return { root, why: state.why }
    if (nowMs - (kept.emptySince ?? nowMs) < EMPTY_BLOCKS_MS) return { root, why: 'empty' }
  }
  if (scanBlock !== null) return scanBlock
  for (const { root, state, kept } of titles) {
    if (state.kind === 'unknown') return { root, why: 'unreadable' }
    if (state.kind === 'read' && typeof kept.back === 'number') return { root, why: 'unscanned' }
  }
  return null
}

export class LibraryHealthReader {
  /**
   * The folder whose look never answered: it holds a thread of the process until it does, and no other
   * of its lane is looked at. Two lanes, so that a videos folder does not hide the titles.
   */
  private readonly hung = new Map<LookLane, string>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: LibraryHealthDeps) {}

  /** A throw: the settings, or what was last seen, cannot be read. */
  read(): Promise<LibraryHealth> {
    return this.oneAtATime(async () => {
      const sources = await this.deps.sources()
      const [seriesFails, moviesFails, { folders, lastScan }] = await Promise.all([
        this.fails('series', sources.series),
        this.fails('movies', sources.movies),
        this.folders(sources),
      ])
      const disks = new Map<number, LibraryDisk>()
      for (const { root, state } of folders) {
        if (state.kind !== 'read') continue
        const { isEmpty, room, device } = state.look
        if (!isEmpty && room !== null && !disks.has(device)) disks.set(device, { root, ...room })
      }
      const problems = folders.flatMap(({ root, state }): readonly LibraryProblem[] =>
        state.kind === 'problem' ? [{ kind: 'folder', root, why: state.why }] : [],
      )
      const scanBlock = scanBlockOf(lastScan, sources)
      const titlesBlock = titlesBlockOf(folders, scanBlock, this.deps.now())
      return {
        problems: [...seriesFails, ...moviesFails, ...problems],
        disks: [...disks.values()],
        unknown: folders.filter(({ state }) => state.kind === 'unknown').map(({ root }) => root),
        titlesBlock,
        isScanHiccup:
          titlesBlock !== null && titlesBlock === scanBlock && lastScan?.isRepeated === false,
      }
    })
  }

  /** After a scan: what each folder has in it, and on which disk. Never throws. */
  async observe(scan: ScanDone): Promise<void> {
    try {
      await this.oneAtATime(async () => this.folders(await this.deps.sources(), scan))
    } catch (error: unknown) {
      this.said('the folders could not be looked at', { error: errMsg(error) })
    }
  }

  private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async fails(
    source: 'series' | 'movies',
    settings: ArrSourceSettings | null,
  ): Promise<readonly LibraryProblem[]> {
    if (settings === null) return []
    try {
      await this.deps.arrFetch(`${settings.baseUrl}/api/v3/system/status`, settings.apiKey)
      return []
    } catch (error: unknown) {
      this.said('a source does not answer', { source, error: errMsg(error) })
      return [{ kind: 'source', source }]
    }
  }

  /** One after the other: a look that hangs holds a thread, and the process has few. */
  private async folders(
    sources: HealthSources,
    scan: ScanDone | null = null,
  ): Promise<{ readonly folders: readonly Folder[]; readonly lastScan: LastScan | null }> {
    const { filled: store, rescan } = this.deps
    const before = await store.get()
    const filled = before.folders
    const folders: Folder[] = []
    for (const ref of foldersOf(sources)) {
      const last = filled[ref.root] ?? {}
      const state = await this.folder(ref, last.disk)
      folders.push({ ...ref, state, kept: this.keptOf(ref, state, last, scan) })
    }
    const kept = Object.fromEntries(
      folders.flatMap((folder) =>
        Object.keys(folder.kept).length === 0 ? [] : [[folder.root, folder.kept]],
      ),
    )
    const known = scan === null ? before.lastScan : lastScanOf(scan, before.lastScan, sources)
    const lastScan = known === null ? null : await this.withDir(known, folders)
    const next: FilledFolders = { folders: kept, lastScan }
    if (JSON.stringify(next) !== JSON.stringify(before)) await store.set(next)
    // Not after a scan that could not read the folders: the next one would be asked for at once, for ever.
    const isOwed = ({ root, kept: { back } }: Folder): boolean =>
      typeof back === 'number' && (scan?.folders.kind === 'read' || filled[root]?.back === null)
    const isDirBack = scan === null && known?.isDirAway === true && lastScan?.isDirAway === false
    if (isDirBack || folders.some(isOwed)) rescan('folder-back')
    else if (lastScan !== null && this.isRetryDue(lastScan)) rescan('retry')
    return { folders, lastScan }
  }

  /** The scan, with whether the folder it could not read inside one of the library still cannot be. */
  private async withDir(scan: LastScan, folders: readonly Folder[]): Promise<LastScan> {
    if (scan.folders.kind !== 'unread' || scan.folders.dir === scan.folders.root) return scan
    const { root, dir } = scan.folders
    const holder = folders.find((folder) => folder.root === root)
    if (holder?.state.kind !== 'read') return scan
    const { kind } = await this.folder({ root: dir, use: holder.use }, undefined)
    return kind === 'unknown' ? scan : { ...scan, isDirAway: kind === 'problem' }
  }

  private isRetryDue({ startedAt, folders, unread }: LastScan): boolean {
    const isWhole = folders.kind === 'read' && unread.length === 0
    return !isWhole && this.deps.now() - startedAt >= RETRY_SCAN_MS
  }

  private keptOf(
    { use }: FolderRef,
    state: FolderState,
    last: FilledFolder,
    scan: ScanDone | null,
  ): FilledFolder {
    if (state.kind === 'unknown') return last
    const nowMs = this.deps.now()
    const disk = last.disk === undefined ? {} : { disk: last.disk }
    if (state.kind === 'problem') {
      return {
        ...disk,
        ...(state.why === 'empty' ? { emptySince: last.emptySince ?? nowMs } : {}),
        ...(use === 'app' ? {} : { back: null }),
      }
    }
    const { isEmpty, device, room } = state.look
    const back = last.back === null ? nowMs : last.back
    // Only a scan that began after it was seen back, and read the folders, has read what is in it.
    const isOwed = back !== undefined && !(scan?.folders.kind === 'read' && scan.startedAt >= back)
    return {
      ...(isEmpty ? {} : { disk: { device, totalBytes: room?.totalBytes ?? null } }),
      ...(isOwed ? { back } : {}),
    }
  }

  private async folder({ root, use }: FolderRef, last: FilledFolder['disk']): Promise<FolderState> {
    const lane: LookLane = use === 'titles' ? 'titles' : 'other'
    const hung = this.hung.get(lane)
    if (hung !== undefined) {
      if (hung === root) return { kind: 'problem', why: 'unreadable' }
      this.said('a folder is not looked at while another one hangs', { root, hung })
      return { kind: 'unknown' }
    }
    let answered = false
    const running = this.deps.look(root).finally(() => {
      answered = true
    })
    let look: FolderLook
    try {
      look = await (this.deps.limit ?? withinLimit)(running)
    } catch (error: unknown) {
      this.said('a folder cannot be read', { root, error: errMsg(error) })
      if (!answered) this.waitFor(lane, root, running)
      return { kind: 'problem', why: 'unreadable' }
    }
    const why = look.isEmpty && last !== undefined ? emptyOn(last, look) : 'same'
    if (why !== 'same') {
      this.said('a folder is empty and may be on another disk than before', { root, why })
      return { kind: 'problem', why }
    }
    if (look.room === null) this.said('the room of a disk cannot be measured', { root })
    return { kind: 'read', look }
  }

  private waitFor(lane: LookLane, root: string, running: Promise<FolderLook>): void {
    this.hung.set(lane, root)
    const free = (): void => {
      this.hung.delete(lane)
    }
    running.then(free, free)
  }

  private said(what: string, meta: Readonly<Record<string, string>>): void {
    this.deps.logger.warn(`library health: ${what}`, { meta })
  }
}
