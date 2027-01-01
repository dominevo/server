/** Typed reads and writes of the offline tables. A row that does not parse is left out, and said. */
import {
  type IScopedLogger,
  MediaOfflineChoiceSchema,
  MediaOfflineFailureSchema,
  MediaOfflinePlanSchema,
} from '@dominevo/types'
import { z } from 'zod'
import { type DbMutationFilter, type LibraryDb, parseRows, queryAll } from '../db.js'
import { OFFLINE_COPIES, OFFLINE_HOLDERS, OFFLINE_TICKETS } from './declarations.js'

export const CopyRowSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  parentId: z.string().nullable(),
  choice: MediaOfflineChoiceSchema,
  plan: MediaOfflinePlanSchema,
  /** The ids of the chosen subtitles. */
  subtitles: z.array(z.string()),
  size: z.number().int(),
  mtimeMs: z.number().int(),
  state: z.enum(['open', 'failed', 'expired']),
  failure: MediaOfflineFailureSchema.nullable(),
  createdAt: z.number().int(),
  askedAt: z.number().int(),
  readyAt: z.number().int().nullable(),
})
export type CopyRow = z.infer<typeof CopyRowSchema>

export const HolderRowSchema = z.object({
  copyId: z.string(),
  userId: z.string(),
  clientId: z.string(),
  askedAt: z.number().int(),
  droppedAt: z.number().int().nullable(),
})
export type HolderRow = z.infer<typeof HolderRowSchema>

export const TicketRowSchema = z.object({
  /** The SHA-256 of the ticket. */
  id: z.string(),
  copyId: z.string(),
  itemId: z.string(),
  fileId: z.string(),
  userId: z.string(),
  clientId: z.string(),
  /** A made file; `null` for the film itself, wherever the catalogue has it. */
  path: z.string().nullable(),
  size: z.number().int(),
  mtimeMs: z.number().int(),
  etag: z.string(),
  contentType: z.string(),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
})
export type TicketRow = z.infer<typeof TicketRowSchema>

export class OfflineRepo {
  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
  ) {}

  async copy(id: string): Promise<CopyRow | null> {
    const [row] = await this.copiesWhere({ id })
    return row ?? null
  }

  /** Every copy that still has, or may still get, its files. */
  async liveCopies(): Promise<CopyRow[]> {
    const rows = await this.copiesWhere({})
    return rows.filter((row) => row.state !== 'expired')
  }

  async putCopy(row: CopyRow): Promise<void> {
    await this.db.upsertMany(OFFLINE_COPIES, ['id'], [row])
  }

  holdersOf(copyId: string): Promise<HolderRow[]> {
    return this.holdersWhere({ copyId })
  }

  heldBy(userId: string, clientId: string): Promise<HolderRow[]> {
    return this.holdersWhere({ userId, clientId })
  }

  heldByPerson(userId: string): Promise<HolderRow[]> {
    return this.holdersWhere({ userId })
  }

  async putHolder(row: HolderRow): Promise<void> {
    await this.db.upsertMany(OFFLINE_HOLDERS, ['copyId', 'userId', 'clientId'], [row])
  }

  async ticket(id: string): Promise<TicketRow | null> {
    const [row] = await this.ticketsWhere({ id })
    return row ?? null
  }

  ticketsOf(copyId: string): Promise<TicketRow[]> {
    return this.ticketsWhere({ copyId })
  }

  async putTicket(row: TicketRow): Promise<void> {
    await this.db.upsertMany(OFFLINE_TICKETS, ['id'], [row])
  }

  async dropTickets(filter: NonNullable<DbMutationFilter['where']>): Promise<void> {
    await this.db.deleteWhere(OFFLINE_TICKETS, { where: filter })
  }

  async dropExpiredTickets(now: number): Promise<void> {
    const old = (await this.ticketsWhere({})).filter((row) => row.expiresAt <= now)
    if (old.length === 0) return
    await this.db.deleteWhere(OFFLINE_TICKETS, { whereIn: { id: old.map((row) => row.id) } })
  }

  private async copiesWhere(where: NonNullable<DbMutationFilter['where']>): Promise<CopyRow[]> {
    const rows = await queryAll(this.db, OFFLINE_COPIES, 'id', { where })
    return parseRows(CopyRowSchema, rows, this.invalid(OFFLINE_COPIES))
  }

  private async holdersWhere(where: NonNullable<DbMutationFilter['where']>): Promise<HolderRow[]> {
    const rows = await queryAll(this.db, OFFLINE_HOLDERS, 'copyId', { where })
    return parseRows(HolderRowSchema, rows, this.invalid(OFFLINE_HOLDERS))
  }

  private async ticketsWhere(where: NonNullable<DbMutationFilter['where']>): Promise<TicketRow[]> {
    const rows = await queryAll(this.db, OFFLINE_TICKETS, 'id', { where })
    return parseRows(TicketRowSchema, rows, this.invalid(OFFLINE_TICKETS))
  }

  private invalid(collection: string): (message: string) => void {
    return (message) => {
      this.logger.warn('an offline row does not parse', { meta: { collection, error: message } })
    }
  }
}
