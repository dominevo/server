/**
 * The followed collections, how each of their movies is followed, and the movies the household stopped, as
 * stored. What changes with a follow is answered as writes, for the transaction that changes the follow.
 */
import type { IScopedLogger } from '@dominevo/types'
import { parseRows, queryAll, type DbScalar, type DbWrite, type LibraryDb } from './db.js'
import {
  COLLECTION_PARTS,
  CollectionPartRowSchema,
  CollectionRowSchema,
  FOLLOWED_COLLECTIONS,
  STOPPED_MOVIES,
  StoppedMovieRowSchema,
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

  /** The movies the household stopped while a followed collection had them, by TMDB id. */
  async stopped(): Promise<ReadonlySet<number>> {
    const rows = parseRows(
      StoppedMovieRowSchema,
      await queryAll(this.db, STOPPED_MOVIES, 'id'),
      this.invalid(STOPPED_MOVIES),
    )
    return new Set(rows.map(({ tmdbId }) => tmdbId))
  }

  async put(row: CollectionRow): Promise<void> {
    await this.db.transact([headWrite(row)])
  }

  /** Somebody follows this movie by itself: it is stopped no more, and stays when its collections go. */
  async followedWrites(tmdbId: number): Promise<readonly DbWrite[]> {
    const parts = await this.parts({ tmdbId })
    return [
      partsWrite(parts.map((row) => ({ ...row, state: 'own' }))),
      { op: 'deleteWhere', collection: STOPPED_MOVIES, filter: { where: { id: String(tmdbId) } } },
    ]
  }
}

export function headWrite(row: CollectionRow): DbWrite {
  const rows = [{ id: String(row.collectionId), ...row }]
  return { op: 'upsertMany', collection: FOLLOWED_COLLECTIONS, conflict: ['id'], rows }
}

export function partsWrite(rows: readonly CollectionPartRow[]): DbWrite {
  const conflict = ['collectionId', 'tmdbId']
  return { op: 'upsertMany', collection: COLLECTION_PARTS, conflict, rows }
}

export function removalWrites(collectionId: number): readonly DbWrite[] {
  const id = String(collectionId)
  return [
    { op: 'deleteWhere', collection: COLLECTION_PARTS, filter: { where: { collectionId } } },
    { op: 'deleteWhere', collection: FOLLOWED_COLLECTIONS, filter: { where: { id } } },
  ]
}

export function stoppedWrite(tmdbId: number, stoppedAt: number): DbWrite {
  const rows = [{ id: String(tmdbId), tmdbId, stoppedAt }]
  return { op: 'upsertMany', collection: STOPPED_MOVIES, conflict: ['id'], rows }
}
