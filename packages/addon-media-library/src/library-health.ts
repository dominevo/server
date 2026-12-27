/**
 * Whether what the library is made of can be read NOW: the apps it takes its catalogue from, its
 * folders, and the room on their disks. Looked at when somebody is about to be told, not kept.
 */
import { opendir, stat, statfs } from 'node:fs/promises'
import type { IScopedLogger } from '@dominevo/types'
import type { ArrFetch } from './arr-client.js'
import type { ArrSourceSettings, ResolvedSources } from './settings.js'

/** A disk of the network may never answer. */
const LOOK_LIMIT_MS = 15_000

export type LibraryProblem =
  | { readonly kind: 'source'; readonly source: 'series' | 'movies' }
  /** `empty`: nothing is in it and the library has files there, as when a disk is not mounted. */
  | { readonly kind: 'folder'; readonly root: string; readonly why: 'unreadable' | 'empty' }

/** One disk, named by the first folder of the library that is on it. */
export interface LibraryDisk {
  readonly root: string
  readonly freeBytes: number
  readonly totalBytes: number
}

export interface LibraryHealth {
  readonly problems: readonly LibraryProblem[]
  /** Without a disk whose room could not be measured: that is not "full". */
  readonly disks: readonly LibraryDisk[]
}

export interface FolderLook {
  readonly isEmpty: boolean
  /** The same for two folders of one disk. */
  readonly device: number
  /** `null`: it could not be measured. */
  readonly room: Pick<LibraryDisk, 'freeBytes' | 'totalBytes'> | null
}

type HealthSources = Pick<ResolvedSources, 'series' | 'movies' | 'folderRoots' | 'videoRoots'>

export interface LibraryHealthDeps {
  /** The ones that are on. */
  readonly sources: () => Promise<HealthSources>
  readonly arrFetch: ArrFetch
  /** A throw: the folder cannot be read. */
  readonly look: (root: string) => Promise<FolderLook>
  /** Whether the library has a file in that folder. */
  readonly holdsFilesIn: (root: string) => Promise<boolean>
  readonly logger: IScopedLogger
  /** Rejects after the limit; the spec's own clock. */
  readonly limit?: <T>(work: Promise<T>) => Promise<T>
}

/** Every folder the library reads now; that of a source that is off is not one of them. */
function rootsOf({
  series,
  movies,
  folderRoots,
  videoRoots = [],
}: HealthSources): readonly string[] {
  const mapped = [series, movies].map((source) => source?.pathTo || source?.pathFrom || '')
  const roots = [...folderRoots, ...videoRoots, ...mapped].map((root) => root.trim())
  return [...new Set(roots)].filter((root) => root !== '').toSorted()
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

export class LibraryHealthReader {
  /** A look that never answers is waited for, not started again: each one holds a thread. */
  private readonly looking = new Map<string, Promise<FolderLook>>()

  constructor(private readonly deps: LibraryHealthDeps) {}

  /** A throw: the settings or the library cannot be read. */
  async read(): Promise<LibraryHealth> {
    const sources = await this.deps.sources()
    const [seriesFails, moviesFails, looks] = await Promise.all([
      this.fails('series', sources.series),
      this.fails('movies', sources.movies),
      Promise.all(rootsOf(sources).map((root) => this.folder(root))),
    ])
    const disks = new Map<number, LibraryDisk>()
    for (const { root, look } of looks) {
      if (look === null || look.isEmpty || look.room === null || disks.has(look.device)) continue
      disks.set(look.device, { root, ...look.room })
    }
    return {
      problems: [...seriesFails, ...moviesFails, ...looks.flatMap(({ problem }) => problem ?? [])],
      disks: [...disks.values()],
    }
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
      this.said('a source does not answer', { source, error: String(error) })
      return [{ kind: 'source', source }]
    }
  }

  private async folder(root: string): Promise<{
    readonly root: string
    readonly look: FolderLook | null
    readonly problem: LibraryProblem | null
  }> {
    let look: FolderLook
    try {
      look = await (this.deps.limit ?? withinLimit)(this.lookOnce(root))
    } catch (error: unknown) {
      this.said('a folder cannot be read', { root, error: String(error) })
      return { root, look: null, problem: { kind: 'folder', root, why: 'unreadable' } }
    }
    if (look.isEmpty && (await this.deps.holdsFilesIn(root))) {
      this.said('a folder is empty and the library has files in it', { root })
      return { root, look, problem: { kind: 'folder', root, why: 'empty' } }
    }
    if (look.room === null) this.said('the room of a disk cannot be measured', { root })
    return { root, look, problem: null }
  }

  private lookOnce(root: string): Promise<FolderLook> {
    const running = this.looking.get(root)
    if (running !== undefined) return running
    const look = this.deps.look(root).finally(() => this.looking.delete(root))
    this.looking.set(root, look)
    return look
  }

  private said(what: string, meta: Readonly<Record<string, string>>): void {
    this.deps.logger.warn(`library health: ${what}`, { meta })
  }
}
