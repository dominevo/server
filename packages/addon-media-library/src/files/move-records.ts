/**
 * The record of a move to another folder, written BEFORE each step: a stop of the process leaves a
 * row that says which side of the step the disk is on.
 */
import { MediaMoveReasonSchema } from '@dominevo/types'
import { z } from 'zod'
import { type DbData, type LibraryDb, parseRows, queryAll } from '../db.js'
import { MOVE_FILES, MOVES } from './declarations.js'
import { MOVED_FILES, OriginRowSchema } from './origins.js'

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
  /** The disk of the destination's library folder when the move started. */
  rootDevice: z.number().int().nullable().catch(null),
  /** Files that did not move, or stayed in both places, with why; bounded. */
  keptFiles: z.array(z.object({ name: z.string(), reason: MediaMoveReasonSchema })).catch([]),
  /** The notification of its end to who started it: still to raise, raised, or never owed. */
  notice: z.enum(['owed', 'sent', 'none']).catch('none'),
  /** When it ended; `null` while it is open. */
  endedAt: z.number().int().nullable().catch(null),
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

/** A move whose files nothing else may touch. */
export const isOpen = (move: MoveRow): boolean =>
  move.state === 'copying' || move.state === 'finishing'

/**
 * The new places of videos a move is still giving their names: while the original is there too, a
 * scan must not catalogue the second copy. Once the library looks at the new place, the record of
 * that file leaves out the old one instead.
 */
export async function unfinishedCopies(
  db: LibraryDb,
  isThere: (path: string) => Promise<boolean>,
  invalid: (message: string) => void,
): Promise<ReadonlySet<string>> {
  const files = parseRows(MoveFileRowSchema, await queryAll(db, MOVE_FILES, 'id'), invalid)
  // Only a last step gives a file its new name: the records of any other move hide nothing.
  const finishing = new Set(
    parseRows(MoveRowSchema, await queryAll(db, MOVES, 'id'), invalid)
      .filter((move) => move.state === 'finishing')
      .map((move) => move.id),
  )
  const out = new Set<string>()
  for (const file of files) {
    if (!finishing.has(file.moveId) || file.origin === null) continue
    if (file.state === 'done' || file.state === 'kept') continue
    const [record] = parseRows(
      OriginRowSchema,
      await db.query(MOVED_FILES, { where: { path: file.toPath }, limit: 1 }),
      invalid,
    )
    if (record?.replaces.some((entry) => entry.path === file.fromPath) === true) continue
    if (await isThere(file.fromPath)) out.add(file.toPath)
  }
  return out
}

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

  /**
   * A new move and its files in one transaction; the finished ones before it are forgotten, unless
   * copies of theirs are still to be removed.
   */
  async open(move: MoveRow, files: readonly MoveFileRow[]): Promise<void> {
    const old: MoveRow[] = []
    for (const row of await this.moves()) {
      if (isOpen(row) || row.notice === 'owed') continue
      if ((await this.files(row.id)).length === 0) old.push(row)
    }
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

  /** One file needs no record any more. */
  async dropFile(id: string): Promise<void> {
    await this.db.deleteWhere(MOVE_FILES, { where: { id } })
  }
}
