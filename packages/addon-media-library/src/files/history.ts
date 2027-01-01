/** Who moved, restored or deleted what. The newest {@link HISTORY_KEPT} rows are kept. */
import { randomUUID } from 'node:crypto'
import type { MediaFileHistory, MediaFileOperation } from '@dominevo/types'
import { z } from 'zod'
import { type LibraryDb, parseRows } from '../db.js'
import type { DominevoUserRef } from '../plex-users.js'
import { FILE_HISTORY } from './declarations.js'

export const HISTORY_KEPT = 500
/** Rows removed at a time once there are more. */
const TRIMMED_AT_A_TIME = 100

const HistoryRowSchema = z.object({
  id: z.string(),
  at: z.number().int(),
  userId: z.string().nullable(),
  operation: z.enum(['bin', 'restore', 'empty', 'expire', 'move', 'use-folder']),
  itemId: z.string().nullable(),
  title: z.string().nullable(),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  kept: z.number().int().nonnegative().catch(0),
})

export interface HistoryEvent {
  readonly operation: MediaFileOperation
  /** `null`: the system, when the days of an entry were over. */
  readonly userId: string | null
  readonly itemId: string | null
  readonly title: string | null
  readonly files: number
  readonly bytes: number
  readonly kept?: number
}

export class FileHistory {
  constructor(
    private readonly db: LibraryDb,
    private readonly now: () => number,
    private readonly invalid: (message: string) => void,
  ) {}

  async record(event: HistoryEvent): Promise<void> {
    const row = { id: randomUUID(), at: this.now(), kept: 0, ...event }
    await this.db.upsertMany(FILE_HISTORY, ['id'], [row])
    const old = await this.db.query(FILE_HISTORY, {
      orderBy: { field: 'at', direction: 'desc' },
      offset: HISTORY_KEPT,
      limit: TRIMMED_AT_A_TIME,
    })
    const ids = old.flatMap((held) => (typeof held['id'] === 'string' ? [held['id']] : []))
    if (ids.length > 0) await this.db.deleteWhere(FILE_HISTORY, { whereIn: { id: ids } })
  }

  async list(
    limit: number,
    users: readonly DominevoUserRef[],
    itemId?: string,
  ): Promise<MediaFileHistory> {
    const rows = await this.db.query(FILE_HISTORY, {
      ...(itemId === undefined ? {} : { where: { itemId } }),
      orderBy: { field: 'at', direction: 'desc' },
      limit,
    })
    const names = new Map(users.map((user) => [user.id, user.username]))
    return parseRows(HistoryRowSchema, rows, this.invalid).map(({ userId, ...row }) => ({
      ...row,
      userName: userId === null ? null : (names.get(userId) ?? null),
    }))
  }
}
