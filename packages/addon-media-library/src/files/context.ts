/** What the bin needs of the rest of the addon, and the lock that keeps its writes one at a time. */
import type { IScopedLogger } from '@dominevo/types'
import type { AuditWriter } from '../audit-ledger.js'
import type { LibraryDb } from '../db.js'
import type { FileActivity } from './activity.js'
import { type BinDisk, presenceOf, type RelocationDisk } from './disk.js'
import { FileHistory } from './history.js'
import { BinRecords } from './records.js'
import { normalRoots, type TargetRoots, targetRootsOf, type TargetSources } from './targets.js'

export interface BinDeps {
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly audit: AuditWriter
  readonly now: () => number
  /** The configured library folders. */
  readonly roots: () => Promise<readonly string[]>
  /** The library's folder settings: which folders a title may go to is decided from them. */
  readonly sources: () => Promise<TargetSources>
  /** Days a file stays in the bin; it throws when the setting cannot be read. */
  readonly keepDays: () => Promise<number>
  /** A scan is walking the library folders now. */
  readonly isScanning: () => boolean
  /** Starts a scan, so the catalogue follows what moved. */
  readonly rescan: () => void
  readonly activity: FileActivity
  readonly disk: BinDisk
  readonly relocation: RelocationDisk
  /** Keeps scans from starting, after the running one ends, until the answer is called. */
  readonly holdScans: () => Promise<() => void>
  readonly wait: (ms: number) => Promise<void>
}

export class BinContext {
  readonly records: BinRecords
  readonly history: FileHistory
  private chain: Promise<unknown> = Promise.resolve()
  /** The items of the titles being moved to another folder, whose files nothing else may touch. */
  moving: () => Promise<ReadonlySet<string>> = async () => new Set()

  readonly deps: BinDeps

  constructor(given: BinDeps) {
    // Every comparison of a path with a library folder is made on the same spelling of it.
    const deps = { ...given, roots: async () => normalRoots(await given.roots()) }
    this.deps = deps
    this.records = new BinRecords(deps.db, deps.logger)
    this.history = new FileHistory(deps.db, deps.now, this.invalid)
  }

  readonly invalid = (message: string): void => {
    this.deps.logger.warn(`dropped an unreadable row: ${message}`)
  }

  /** Where a title may be moved or pointed now. */
  async targets(): Promise<TargetRoots> {
    return targetRootsOf(await this.deps.sources())
  }

  /** The library folders, asked once per operation: one that cannot be reached is said here. */
  async roots(): Promise<readonly string[]> {
    const configured = await this.deps.roots()
    const away: string[] = []
    for (const root of configured) {
      if ((await presenceOf(root)) !== 'yes') away.push(root)
    }
    if (away.length > 0) {
      this.deps.logger.warn('library folder not reachable', { meta: { count: away.length } })
      this.deps.logger.debug('library folders not reachable', { meta: { folders: away } })
    }
    return configured
  }

  /** One move, restore or deletion at a time. */
  locked<T>(run: () => Promise<T>): Promise<T> {
    const next = this.chain.then(run, run)
    this.chain = next.catch(() => {})
    return next
  }
}
