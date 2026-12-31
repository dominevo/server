/** The stored rows of the bin and of the history, read and written in one place. */
import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import { type DbWrite, type LibraryDb, parseRows, queryAll } from '../db.js'
import { ChosenMatchRowSchema, ItemRowSchema, WatchlistRowSchema } from '../rows.js'
import { BIN_ENTRIES, BIN_FILES } from './declarations.js'

/** The catalogue rows a restore puts back: the scan removes them while the files are in the bin. */
export const SnapshotSchema = z.object({
  items: z.array(ItemRowSchema),
  watchlist: z.array(WatchlistRowSchema),
  chosen: z.array(ChosenMatchRowSchema),
})
export type Snapshot = z.infer<typeof SnapshotSchema>

export const BinEntryRowSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  title: z.string(),
  kind: z.enum(['series', 'movie']),
  /** `null` when the stored date cannot be read: such an entry never expires. */
  binnedAt: z.number().int().nullable().catch(null),
  /** The days this entry was promised, and how much of them has gone. Unreadable: never expires. */
  keepDays: z.number().int().positive().nullable().catch(null),
  ageMs: z.number().int().nonnegative().nullable().catch(null),
  /** When the age was last brought up to date. */
  agedAt: z.number().int().nullable().catch(null),
  userId: z.string(),
  snapshot: SnapshotSchema.catch({ items: [], watchlist: [], chosen: [] }),
})
export type BinEntryRow = z.infer<typeof BinEntryRowSchema>

/**
 * `moving` and `restoring` are written BEFORE the rename and replaced after it: a row left in one of
 * them was interrupted, and the next pass reads the disk to say which side of the rename it is on.
 */
export const BinFileRowSchema = z.object({
  id: z.string(),
  entryId: z.string(),
  name: z.string(),
  /** The real path, where a restore puts the file back. */
  fromPath: z.string(),
  /** The path it was found at, which the catalogue holds and may go through a linked folder. */
  cataloguePath: z.string(),
  binPath: z.string(),
  sizeBytes: z.number().int(),
  mtimeMs: z.number().int(),
  isVideo: z.coerce.boolean(),
  state: z.enum(['moving', 'binned', 'restoring']),
})
export type BinFileRow = z.infer<typeof BinFileRowSchema>

export class BinRecords {
  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
  ) {}

  private invalid = (message: string): void =>
    this.logger.warn(`dropped an unreadable bin row: ${message}`)

  async entries(): Promise<readonly BinEntryRow[]> {
    return parseRows(BinEntryRowSchema, await queryAll(this.db, BIN_ENTRIES, 'id'), this.invalid)
  }

  async entry(id: string): Promise<BinEntryRow | undefined> {
    const rows = await this.db.query(BIN_ENTRIES, { where: { id }, limit: 1 })
    return parseRows(BinEntryRowSchema, rows, this.invalid)[0]
  }

  async files(entryId?: string): Promise<readonly BinFileRow[]> {
    const filter = entryId === undefined ? {} : { where: { entryId } }
    const rows = await queryAll(this.db, BIN_FILES, 'id', filter)
    return parseRows(BinFileRowSchema, rows, this.invalid)
  }

  /** The entry and its files in one transaction, before anything is renamed. */
  async open(entry: BinEntryRow, files: readonly BinFileRow[]): Promise<void> {
    await this.db.transact([
      { op: 'upsertMany', collection: BIN_ENTRIES, conflict: ['id'], rows: [entry] },
      fileWrite(files),
    ])
  }

  async putEntry(entry: BinEntryRow): Promise<void> {
    await this.db.upsertMany(BIN_ENTRIES, ['id'], [entry])
  }

  async put(file: BinFileRow): Promise<void> {
    await this.db.transact([fileWrite([file])])
  }

  async drop(fileId: string): Promise<void> {
    await this.db.deleteWhere(BIN_FILES, { where: { id: fileId } })
  }

  /** Forgets an entry that holds no file any more. */
  async closeIfEmpty(entryId: string): Promise<void> {
    if ((await this.db.count(BIN_FILES, { where: { entryId } })) > 0) return
    await this.db.deleteWhere(BIN_ENTRIES, { where: { id: entryId } })
  }
}

function fileWrite(rows: readonly BinFileRow[]): DbWrite {
  return { op: 'upsertMany', collection: BIN_FILES, conflict: ['id'], rows }
}
