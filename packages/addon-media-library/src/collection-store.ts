/** The followed collections and how each of their movies is followed, as stored. */
import type { IScopedLogger } from '@dominevo/types'
import { parseRows, queryAll, type DbScalar, type LibraryDb } from './db.js'
import {
  COLLECTION_PARTS,
  CollectionPartRowSchema,
  CollectionRowSchema,
  FOLLOWED_COLLECTIONS,
  type CollectionPartRow,
  type CollectionRow,
} from './rows.js'

export class CollectionStore {
  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
  ) {}

  private invalid =
    (collection: string) =>
    (message: string): void =>
      this.logger.warn(`dropped an unreadable ${collection} row: ${message}`)

  async all(): Promise<readonly CollectionRow[]> {
    return parseRows(
      CollectionRowSchema,
      await queryAll(this.db, FOLLOWED_COLLECTIONS, 'id'),
      this.invalid(FOLLOWED_COLLECTIONS),
    )
  }

  async get(collectionId: number): Promise<CollectionRow | undefined> {
    return (await this.all()).find((row) => row.collectionId === collectionId)
  }

  /** Every part of every followed collection, or those that match. */
  async parts(
    where: Readonly<Record<string, DbScalar>> = {},
  ): Promise<readonly CollectionPartRow[]> {
    return parseRows(
      CollectionPartRowSchema,
      await queryAll(this.db, COLLECTION_PARTS, 'tmdbId', { where }),
      this.invalid(COLLECTION_PARTS),
    )
  }

  async put(row: CollectionRow): Promise<void> {
    await this.db.upsertMany(
      FOLLOWED_COLLECTIONS,
      ['id'],
      [{ id: String(row.collectionId), ...row }],
    )
  }

  async putParts(rows: readonly CollectionPartRow[]): Promise<void> {
    if (rows.length === 0) return
    await this.db.upsertMany(COLLECTION_PARTS, ['collectionId', 'tmdbId'], [...rows])
  }

  async remove(collectionId: number): Promise<void> {
    await this.db.deleteWhere(COLLECTION_PARTS, { where: { collectionId } })
    await this.db.deleteWhere(FOLLOWED_COLLECTIONS, { where: { id: String(collectionId) } })
  }

  /** Somebody followed this movie by itself: it stays when its collection is no longer followed. */
  async markFollowed(tmdbId: number): Promise<void> {
    await this.putParts((await this.parts({ tmdbId })).map((row) => ({ ...row, state: 'own' })))
  }
}
