/** What the bin needs of the rest of the addon, and the lock that keeps its writes one at a time. */
import type { IScopedLogger } from '@dominevo/types'
import type { AuditWriter } from '../audit-ledger.js'
import type { LibraryDb } from '../db.js'
import type { FileActivity } from './activity.js'
import type { BinDisk } from './disk.js'
import { FileHistory } from './history.js'
import { BinRecords } from './records.js'

export interface BinDeps {
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly audit: AuditWriter
  readonly now: () => number
  /** The configured library folders. */
  readonly roots: () => Promise<readonly string[]>
  /** Days a file stays in the bin; it throws when the setting cannot be read. */
  readonly keepDays: () => Promise<number>
  /** A scan is walking the library folders now. */
  readonly isScanning: () => boolean
  /** Starts a scan, so the catalogue follows what moved. */
  readonly rescan: () => void
  readonly activity: FileActivity
  readonly disk: BinDisk
}

export class BinContext {
  readonly records: BinRecords
  readonly history: FileHistory
  private chain: Promise<unknown> = Promise.resolve()

  constructor(readonly deps: BinDeps) {
    this.records = new BinRecords(deps.db, deps.logger)
    this.history = new FileHistory(deps.db, deps.now, this.invalid)
  }

  readonly invalid = (message: string): void => {
    this.deps.logger.warn(`dropped an unreadable row: ${message}`)
  }

  /** One move, restore or deletion at a time. */
  locked<T>(run: () => Promise<T>): Promise<T> {
    const next = this.chain.then(run, run)
    this.chain = next.catch(() => {})
    return next
  }
}
