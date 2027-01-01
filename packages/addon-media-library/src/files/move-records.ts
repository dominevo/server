/**
 * The record of a move to another folder, written BEFORE each step: a stop of the process leaves a
 * row that says which side of the step the disk is on.
 */
import { MediaMoveReasonSchema } from '@dominevo/types'
import { z } from 'zod'
import { type DbData, type LibraryDb, parseRows, queryAll } from '../db.js'
import { MOVE_FILES, MOVES } from './declarations.js'
import { OriginRowSchema } from './origins.js'

/**
 * `copying`: nothing of the originals was touched, and a stop undoes the copies. `finishing`: the new
 * places are being taken and the originals removed; a stop finishes it.
 */
export const MoveRowSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  title: z.string(),
  kind: z.enum(['series', 'movie']),
  userId: z.string(),
  at: z.number().int(),
  state: z.enum(['copying', 'finishing', 'done', 'stopped', 'failed', 'interrupted']),
  reason: MediaMoveReasonSchema.nullable().catch(null),
  /** The new folder of the title. */
  target: z.string(),
  filesTotal: z.number().int(),
  filesDone: z.number().int(),
  /** Files left where they were. */
  filesKept: z.number().int(),
  bytesTotal: z.number().int(),
  bytesDone: z.number().int(),
  /** The folders the move made, removed again when they hold nothing. */
  made: z.array(z.string()).catch([]),
})
export type MoveRow = z.infer<typeof MoveRowSchema>

export const MoveFileRowSchema = z.object({
  id: z.string(),
  moveId: z.string(),
  name: z.string(),
  fromPath: z.string(),
  toPath: z.string(),
  /** Set for a file of another disk: where its copy waits. */
  partPath: z.string().nullable(),
  /** The library folder of the destination. */
  root: z.string(),
  sizeBytes: z.number().int(),
  mtimeMs: z.number().int(),
  /** `placing`: the new name is being given. `placed`: it is there. `done` and `kept` are final. */
  state: z.enum(['planned', 'copying', 'copied', 'placing', 'placed', 'done', 'kept']),
  /** What a video is; `null` for a file that goes with it. */
  origin: OriginRowSchema.nullable(),
})
export type MoveFileRow = z.infer<typeof MoveFileRowSchema>

export class MoveRecords {
  constructor(
    private readonly db: LibraryDb,
    private readonly invalid: (message: string) => void,
  ) {}

  async moves(): Promise<readonly MoveRow[]> {
    return parseRows(MoveRowSchema, await queryAll(this.db, MOVES, 'id'), this.invalid)
  }

  async files(moveId: string): Promise<readonly MoveFileRow[]> {
    const rows = await queryAll(this.db, MOVE_FILES, 'id', { where: { moveId } })
    return parseRows(MoveFileRowSchema, rows, this.invalid)
  }

  /** A new move and its files in one transaction; the finished ones before it are forgotten. */
  async open(move: MoveRow, files: readonly MoveFileRow[]): Promise<void> {
    const old = (await this.moves()).filter((row) => row.state !== 'finishing')
    const rows: readonly DbData[] = files
    await this.db.transact([
      ...(old.length === 0
        ? []
        : [
            {
              op: 'deleteWhere' as const,
              collection: MOVES,
              filter: { whereIn: { id: old.map((row) => row.id) } },
            },
          ]),
      { op: 'upsertMany', collection: MOVES, conflict: ['id'], rows: [move] },
      { op: 'upsertMany', collection: MOVE_FILES, conflict: ['id'], rows },
    ])
  }

  async put(move: MoveRow): Promise<void> {
    await this.db.upsertMany(MOVES, ['id'], [move])
  }

  async putFile(file: MoveFileRow): Promise<void> {
    await this.db.upsertMany(MOVE_FILES, ['id'], [file])
  }

  async closeFiles(moveId: string): Promise<void> {
    await this.db.deleteWhere(MOVE_FILES, { where: { moveId } })
  }
}
