import type { MediaWatchState } from '@dominevo/types'
import { z } from 'zod'
import { type LibraryDb, parseRows, walkByKey } from './db.js'
import type { LibraryIndex } from './library-index.js'
import { PROGRESS, ProgressRowSchema } from './rows.js'

/**
 * Where one person stands with every title, read from THEIR progress rows only: the rows are asked
 * for by user id (the key the collection is clustered on) and joined to the index in memory.
 */

const MARK_COLUMNS = ['itemId', 'positionMs', 'watched', 'updatedAt'] as const

const MarkRowSchema = ProgressRowSchema.pick({
  itemId: true,
  positionMs: true,
  watched: true,
  updatedAt: true,
})
type MarkRow = z.infer<typeof MarkRowSchema>

export interface TitleWatch {
  readonly state: MediaWatchState
  /** When the person last watched it or anything under it; `null` when never. */
  readonly lastWatchedAt: number | null
}

/** Never watched and never started: what a title without a mark is. */
export const UNWATCHED: TitleWatch = { state: 'unwatched', lastWatchedAt: null }

/**
 * The state of a level from what it holds, the rule the app's watched marks follow
 * (`watchActions`): everything watched is `watched`, nothing watched or started is `unwatched`,
 * anything between is `inProgress`. A level that holds nothing is `unwatched`.
 */
export function watchStateOf(watched: number, started: number, total: number): MediaWatchState {
  if (total > 0 && watched >= total) return 'watched'
  return watched > 0 || started > 0 ? 'inProgress' : 'unwatched'
}

/**
 * The state of a title from the marks of what is watched under it (`ids`). `counted` are the ones a
 * person can finish: an episode without a file keeps no series from being watched.
 */
function titleWatch(
  marks: ReadonlyMap<string, MarkRow>,
  ids: readonly string[],
  counted: readonly string[],
): TitleWatch {
  let watched = 0
  let started = 0
  let last: number | null = null
  for (const id of ids) {
    const mark = marks.get(id)
    if (mark === undefined) continue
    if (mark.watched) watched += 1
    else if (mark.positionMs > 0) started += 1
    else continue
    if (last === null || mark.updatedAt > last) last = mark.updatedAt
  }
  if (last === null) return UNWATCHED
  const finished = counted.length > 0 && counted.every((id) => marks.get(id)?.watched === true)
  return {
    state: finished ? 'watched' : watchStateOf(watched, started, ids.length),
    lastWatchedAt: last,
  }
}

export type TitleWatchMap = ReadonlyMap<string, TitleWatch>

/** The watch state of every title of `index` for `userId`. Throws when the rows cannot be read. */
export async function readTitleWatch(
  db: LibraryDb,
  index: LibraryIndex,
  userId: string,
  onInvalid: (message: string) => void,
): Promise<TitleWatchMap> {
  const marks = new Map(
    parseRows(
      MarkRowSchema,
      await walkByKey(db, PROGRESS, 'itemId', { userId }, MARK_COLUMNS),
      onInvalid,
    ).map((row) => [row.itemId, row]),
  )
  const out = new Map<string, TitleWatch>()
  if (marks.size === 0) return out
  for (const title of index.titles) {
    const watch =
      title.childIds.length === 0
        ? titleWatch(marks, [title.id], [title.id])
        : titleWatch(marks, title.childIds, title.playableChildIds)
    if (watch !== UNWATCHED) out.set(title.id, watch)
  }
  return out
}

interface HeldWatch {
  readonly progressVersion: number
  readonly index: LibraryIndex
  readonly map: TitleWatchMap
}

/** How many people's states are kept at once; the one read longest ago goes first. */
export const WATCH_STATES_KEPT = 16

/**
 * Each person's states, kept until their source changes: a write of the progress collection or a
 * new index. A read that fails is an error to the caller and is not kept.
 */
export class WatchStates {
  private readonly held = new Map<string, HeldWatch>()

  constructor(
    private readonly db: LibraryDb,
    private readonly onInvalid: (message: string) => void,
  ) {}

  async of(userId: string, index: LibraryIndex): Promise<TitleWatchMap> {
    const progressVersion = this.db.versions.of(PROGRESS)
    const held = this.held.get(userId)
    if (held !== undefined && held.progressVersion === progressVersion && held.index === index) {
      // Read again: it moves to the young end.
      this.held.delete(userId)
      this.held.set(userId, held)
      return held.map
    }
    // An entry of an older index would keep that whole index alive.
    for (const [key, entry] of this.held) {
      if (entry.index !== index) this.held.delete(key)
    }
    const map = await readTitleWatch(this.db, index, userId, this.onInvalid)
    if (this.db.versions.of(PROGRESS) === progressVersion) {
      this.held.delete(userId)
      this.held.set(userId, { progressVersion, index, map })
      for (const oldest of this.held.keys()) {
        if (this.held.size <= WATCH_STATES_KEPT) break
        this.held.delete(oldest)
      }
    }
    return map
  }
}
