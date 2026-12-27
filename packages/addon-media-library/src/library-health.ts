/**
 * Whether what the library is made of can be read NOW: the apps it takes its catalogue from, its
 * folders, and the room on their disks. Looked at when somebody is about to be told.
 *
 * An empty folder is a problem only when it had something in it on ANOTHER disk: which disk each folder
 * was last seen on, with something in it, is kept. One that was emptied on its own disk is not.
 */
import { opendir, stat, statfs } from 'node:fs/promises'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import type { ArrFetch } from './arr-client.js'
import type { LibraryDisk, LibraryProblem } from './library-problems.js'
import type { ArrSourceSettings, ResolvedSources } from './settings.js'

/** Where the addon keeps which disk each folder was on. */
export const FILLED_FOLDERS_KEY = 'mediaFilledFolders'
/** A disk of the network may never answer. */
const LOOK_LIMIT_MS = 15_000

export interface LibraryHealth {
  readonly problems: readonly LibraryProblem[]
  /** Without a disk whose room could not be measured: that is not "full". */
  readonly disks: readonly LibraryDisk[]
  /** Folders that were not looked at: whether they can be read is not known. */
  readonly unknown: readonly string[]
  /** Whether every folder that holds series and movies was read. */
  readonly titlesRead: boolean
}

export interface FolderLook {
  readonly isEmpty: boolean
  /** The same for two folders of one disk; another one after a restart, for some disks. */
  readonly device: number
  /** `null`: it could not be measured. */
  readonly room: Pick<LibraryDisk, 'freeBytes' | 'totalBytes'> | null
}

/** By folder: the disk it was on when something was last seen in it. */
export const FilledFoldersSchema = z.record(
  z.string(),
  z.object({ device: z.number(), totalBytes: z.number().nullable() }),
)
export type FilledFolders = z.infer<typeof FilledFoldersSchema>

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
  readonly logger: IScopedLogger
  /** Rejects after the limit; the spec's own clock. */
  readonly limit?: <T>(work: Promise<T>) => Promise<T>
}

type FolderState =
  | { readonly kind: 'read'; readonly look: FolderLook }
  | { readonly kind: 'problem'; readonly why: 'unreadable' | 'empty' }
  | { readonly kind: 'unknown' }

interface Folder {
  readonly root: string
  readonly state: FolderState
}

function distinct(roots: readonly string[]): readonly string[] {
  return [...new Set(roots.map((root) => root.trim()))].filter((root) => root !== '').toSorted()
}

/** The folders of series and movies the library reads now; that of a source that is off is not one. */
function titleRootsOf({ series, movies, folderRoots }: HealthSources): readonly string[] {
  const mapped = [series, movies].map((source) => source?.pathTo || source?.pathFrom || '')
  return distinct([...folderRoots, ...mapped])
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

/** The number of a disk may change at a restart, its size does not. */
function isSameDisk(last: FilledFolders[string], { device, room }: FolderLook): boolean {
  return last.device === device || (room !== null && room.totalBytes === last.totalBytes)
}

export class LibraryHealthReader {
  /** The folder whose look never answered: it holds a thread of the process until it does. */
  private hung: string | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: LibraryHealthDeps) {}

  /** A throw: the settings, or what was last seen, cannot be read. */
  read(): Promise<LibraryHealth> {
    return this.oneAtATime(async () => {
      const sources = await this.deps.sources()
      const [seriesFails, moviesFails, folders] = await Promise.all([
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
      const titleRoots = titleRootsOf(sources)
      const problems = folders.flatMap(({ root, state }): readonly LibraryProblem[] =>
        state.kind === 'problem' ? [{ kind: 'folder', root, why: state.why }] : [],
      )
      return {
        problems: [...seriesFails, ...moviesFails, ...problems],
        disks: [...disks.values()],
        unknown: folders.filter(({ state }) => state.kind === 'unknown').map(({ root }) => root),
        titlesRead: folders.every(
          ({ root, state }) => state.kind === 'read' || !titleRoots.includes(root),
        ),
      }
    })
  }

  /** After a scan: which folders have something in them, and on which disk. Never throws. */
  async observe(): Promise<void> {
    try {
      await this.oneAtATime(async () => this.folders(await this.deps.sources()))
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
  private async folders(sources: HealthSources): Promise<readonly Folder[]> {
    const filled = await this.deps.filled.get()
    const folders: Folder[] = []
    const next = new Map<string, FilledFolders[string]>()
    for (const root of distinct([...titleRootsOf(sources), ...(sources.videoRoots ?? [])])) {
      const last = filled[root]
      const state = await this.folder(root, last)
      folders.push({ root, state })
      if (state.kind !== 'read') {
        if (last !== undefined) next.set(root, last)
      } else if (!state.look.isEmpty) {
        const { device, room } = state.look
        next.set(root, { device, totalBytes: room?.totalBytes ?? null })
      }
    }
    const kept = Object.fromEntries(next)
    if (JSON.stringify(kept) !== JSON.stringify(filled)) await this.deps.filled.set(kept)
    return folders
  }

  private async folder(
    root: string,
    last: FilledFolders[string] | undefined,
  ): Promise<FolderState> {
    if (this.hung !== null) {
      if (this.hung === root) return { kind: 'problem', why: 'unreadable' }
      this.said('a folder is not looked at while another one hangs', { root, hung: this.hung })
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
      if (!answered) this.waitFor(root, running)
      return { kind: 'problem', why: 'unreadable' }
    }
    if (look.isEmpty && last !== undefined && !isSameDisk(last, look)) {
      this.said('a folder is empty and on another disk than before', { root })
      return { kind: 'problem', why: 'empty' }
    }
    if (look.room === null) this.said('the room of a disk cannot be measured', { root })
    return { kind: 'read', look }
  }

  private waitFor(root: string, running: Promise<FolderLook>): void {
    this.hung = root
    const free = (): void => {
      this.hung = null
    }
    running.then(free, free)
  }

  private said(what: string, meta: Readonly<Record<string, string>>): void {
    this.deps.logger.warn(`library health: ${what}`, { meta })
  }
}
