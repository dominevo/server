import { access, rename } from 'node:fs/promises'
import { join } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import {
  ARR_LISTED,
  ARR_SOURCE_IDS,
  addCounts,
  type ArrImportReport,
  type ArrPair,
  type ArrReportEntry,
  type ArrSkip,
  isArrRow,
  mergedItemRow,
  planArrImport,
} from './arr-import.js'
import {
  copyState,
  deleteState,
  hasState,
  type ItemState,
  loadStates,
  NO_COUNTS,
  NO_STATE,
  type StateCounts,
} from './arr-import-state.js'
import { loadChosen } from './chosen-store.js'
import { namesAnother } from './chosen-source.js'
import { parseRows, queryAll, queryAllIn, type LibraryDb } from './db.js'
import type { MatchGate } from './match-gate.js'
import { FOLDER } from './folder-items.js'
import type { LibraryStore } from './library-store.js'
import { onlineSubtitleFolderName } from './online-subtitles.js'
import { keepStoredMatch } from './chosen-items.js'
import { ITEMS, ItemRowSchema, type ChosenMatchRow, type ItemRow } from './rows.js'
import { folderOf as trickplayFolderOf } from './trickplay.js'

/** Pairs handled per round: one read of the state per collection, then a copy and a delete per pair. */
export const ARR_CHUNK = 500

export interface ArrImportDeps {
  readonly store: LibraryStore
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly trickplayDir: string
  readonly onlineSubtitlesDir: string
  readonly gate: MatchGate
}

type DirMove = 'renamed' | 'skipped' | 'none'

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  )

const entryOf = (skip: ArrSkip): ArrReportEntry => ({
  id: skip.row.id,
  title: skip.row.title,
  why: skip.why,
})

/** Rename `<dir>/<from>` onto `<dir>/<to>` only when the target is absent; a failure is logged and skipped. */
async function moveDir(
  deps: ArrImportDeps,
  dir: string,
  from: string,
  to: string,
  itemId: string,
): Promise<DirMove> {
  const source = join(dir, from)
  if (!(await exists(source))) return 'none'
  if (await exists(join(dir, to))) {
    deps.logger.info('arr import: cache dir left, the target already has one', {
      tags: { itemId },
      meta: { dir: source },
    })
    return 'skipped'
  }
  try {
    await rename(source, join(dir, to))
    return 'renamed'
  } catch (error) {
    deps.logger.warn('arr import: cache dir not renamed', {
      tags: { itemId },
      meta: {
        dir: source,
        error: error instanceof Error ? error.message : String(error),
      },
    })
    return 'skipped'
  }
}

async function loadFolderRows(
  db: LibraryDb,
  filePaths: readonly string[],
  onInvalid: (message: string) => void,
): Promise<ItemRow[]> {
  const out: ItemRow[] = []
  for (let i = 0; i < filePaths.length; i += ARR_CHUNK) {
    const rows = await queryAll(db, ITEMS, 'id', {
      where: { sourceId: FOLDER },
      whereIn: { filePath: filePaths.slice(i, i + ARR_CHUNK) },
    })
    out.push(...parseRows(ItemRowSchema, rows, onInvalid))
  }
  return out
}

async function loadFolderParents(
  db: LibraryDb,
  ids: readonly string[],
  onInvalid: (message: string) => void,
): Promise<ItemRow[]> {
  const out: ItemRow[] = []
  for (let i = 0; i < ids.length; i += ARR_CHUNK) {
    const rows = await queryAll(db, ITEMS, 'id', {
      whereIn: { id: ids.slice(i, i + ARR_CHUNK) },
    })
    out.push(...parseRows(ItemRowSchema, rows, onInvalid))
  }
  return out
}

interface Tally {
  stores: StateCounts
  trickplay: number
  subtitles: number
  trickplaySkipped: number
  subtitlesSkipped: number
  emptyKept: number
  emptyDeleted: number
}

interface PairOutcome {
  readonly counts: StateCounts
  readonly trickplay: DirMove
  readonly subtitles: DirMove
  readonly emptyKept: number
  readonly emptyDeleted: number
}

/**
 * An empty arr episode (no file) with any state row is KEPT: re-parented under the folder series, its
 * `sourceId` left alone (an off source is never pruned). One with no state at all is deleted.
 */
async function settleEmptyEpisodes(
  deps: ArrImportDeps,
  pair: ArrPair,
  states: ReadonlyMap<string, ItemState>,
  dry: boolean,
): Promise<{ kept: number; deleted: number }> {
  const kept = pair.emptyEpisodes.filter((row) => hasState(states.get(row.id) ?? NO_STATE))
  const dropped = pair.emptyEpisodes.filter((row) => !kept.includes(row))
  if (!dry) {
    if (kept.length > 0)
      await deps.db.upsertMany(
        ITEMS,
        ['id'],
        kept.map((row) => ({ ...row, parentId: pair.target.id })),
      )
    if (dropped.length > 0)
      await deps.db.deleteWhere(ITEMS, { whereIn: { id: dropped.map((row) => row.id) } })
  }
  for (const row of kept)
    deps.logger.info('arr import: episode without a file kept, it carries state', {
      tags: { itemId: row.id },
      meta: { parent: pair.target.id },
    })
  return { kept: kept.length, deleted: dropped.length }
}

/**
 * The pair and the choices as they are NOW: the plan was read before, and a person may have chosen a
 * title since. A choice made about another title than the arr row holds is left behind.
 */
async function freshPair(
  deps: ArrImportDeps,
  planned: ArrPair,
  states: ReadonlyMap<string, ItemState>,
): Promise<{ readonly pair: ArrPair; readonly states: ReadonlyMap<string, ItemState> }> {
  const warn = (message: string): void =>
    deps.logger.warn('arr import: row skipped', { meta: { message } })
  const ids = [planned.arr, planned.target, ...planned.emptyEpisodes].map((row) => row.id)
  const rows = new Map(
    parseRows(ItemRowSchema, await queryAllIn(deps.db, ITEMS, 'id', 'id', ids), warn).map((row) => [
      row.id,
      row,
    ]),
  )
  const latest = (row: ItemRow): ItemRow => rows.get(row.id) ?? row
  const arr = { ...planned.arr, ...latest(planned.arr) }
  const target = latest(planned.target)
  const chosen = await loadChosen(deps.db, warn)
  const own = (id: string): readonly ChosenMatchRow[] => {
    const row = chosen.get(id)
    return row === undefined ? [] : [row]
  }
  const moving = own(arr.id).filter((choice) => {
    const was = choice.sourceSays ?? null
    const now = arr.sourceSays ?? null
    if (was === null || now === null || !namesAnother(was, now)) return true
    deps.logger.warn('arr import: chosen title dropped, its source now names another title', {
      tags: { itemId: arr.id },
      meta: { reason: 'source-names-another', was: was.title, now: now.title },
    })
    return false
  })
  // It is about the target from here on, and about what the target's files say.
  const moved = moving.map((choice) => ({ ...choice, sourceSays: target.sourceSays ?? null }))
  return {
    pair: { arr, target, emptyEpisodes: planned.emptyEpisodes.map(latest) },
    states: new Map([
      ...states,
      [arr.id, { ...(states.get(arr.id) ?? NO_STATE), chosen: moved }],
      [target.id, { ...(states.get(target.id) ?? NO_STATE), chosen: own(target.id) }],
    ]),
  }
}

async function movePair(
  deps: ArrImportDeps,
  planned: ArrPair,
  loaded: ReadonlyMap<string, ItemState>,
  dry: boolean,
): Promise<PairOutcome> {
  const { pair, states } = await freshPair(deps, planned, loaded)
  const { arr, target } = pair
  const counts = await copyState(
    deps,
    target.id,
    states.get(arr.id) ?? NO_STATE,
    states.get(target.id) ?? NO_STATE,
    dry,
  )
  const empty = await settleEmptyEpisodes(deps, pair, states, dry)
  const outcome = { counts, emptyKept: empty.kept, emptyDeleted: empty.deleted }
  if (dry) return { ...outcome, trickplay: 'none', subtitles: 'none' }
  const merged = mergedItemRow(arr, target)
  // With the choice goes what was read for it: the target may still show the title it was taken for.
  const chose = (states.get(arr.id)?.chosen.length ?? 0) > 0
  const moves = chose && (states.get(target.id)?.chosen.length ?? 0) === 0
  await deps.db.upsertMany(ITEMS, ['id'], [moves ? keepStoredMatch(merged, arr) : { ...merged }])
  // A scan reading meanwhile did not know the choice had moved here.
  if (moves) deps.gate.noteWritten([target.id])
  const trickplay = await moveDir(
    deps,
    deps.trickplayDir,
    trickplayFolderOf(arr.id),
    trickplayFolderOf(target.id),
    arr.id,
  )
  const subtitles = await moveDir(
    deps,
    deps.onlineSubtitlesDir,
    onlineSubtitleFolderName(arr.id),
    onlineSubtitleFolderName(target.id),
    arr.id,
  )
  await deleteState(deps.db, arr.id)
  await deps.db.deleteWhere(ITEMS, { where: { id: arr.id } })
  return { ...outcome, trickplay, subtitles }
}

/**
 * One import pass. `preview` reads everything and writes nothing. `run` moves each linked pair
 * copy-then-delete, in chunks; a failure stops the run where it is (the arr rows of the pairs not yet
 * done are untouched) and the report says how far it got. Run again: a done pair is gone, so nothing moves twice.
 */
export async function runArrImport(
  deps: ArrImportDeps,
  mode: 'preview' | 'run',
): Promise<ArrImportReport> {
  const { logger, db } = deps
  const dry = mode === 'preview'
  const startedAt = deps.now()
  const onInvalid = (message: string): void =>
    logger.warn('arr import: row skipped', { meta: { message } })
  const arrRows = parseRows(
    ItemRowSchema,
    await queryAll(db, ITEMS, 'id', {
      whereIn: { sourceId: [...ARR_SOURCE_IDS] },
    }),
    onInvalid,
  ).filter(isArrRow)
  const paths = [
    ...new Set(arrRows.flatMap((row) => (row.filePath === null ? [] : [row.filePath]))),
  ]
  const folderRows = await loadFolderRows(db, paths, onInvalid)
  const folderByPath = new Map(
    folderRows.flatMap((row) => (row.filePath === null ? [] : [[row.filePath, row] as const])),
  )
  const parentIds = [
    ...new Set(folderRows.flatMap((row) => (row.parentId === null ? [] : [row.parentId]))),
  ]
  const folderById = new Map(
    (await loadFolderParents(db, parentIds, onInvalid)).map((row) => [row.id, row] as const),
  )
  const plan = planArrImport({ arrRows, folderByPath, folderById })
  for (const skip of [...plan.unmatched, ...plan.split])
    logger.info('arr import: pair skipped', {
      tags: { itemId: skip.row.id },
      meta: { title: skip.row.title, why: skip.why },
    })

  const tally: Tally = {
    stores: NO_COUNTS,
    trickplay: 0,
    subtitles: 0,
    trickplaySkipped: 0,
    subtitlesSkipped: 0,
    emptyKept: 0,
    emptyDeleted: 0,
  }
  let done = 0
  let stoppedAt: string | null = null
  let error: string | null = null
  for (let i = 0; i < plan.pairs.length && error === null; i += ARR_CHUNK) {
    const chunk = plan.pairs.slice(i, i + ARR_CHUNK)
    const states = await loadStates(
      db,
      chunk.flatMap((pair) => [
        pair.arr.id,
        pair.target.id,
        ...pair.emptyEpisodes.map((row) => row.id),
      ]),
      onInvalid,
    )
    for (const pair of chunk) {
      try {
        // One check-and-write with whoever else writes a match.
        const moved = await deps.gate.exclusive(() => movePair(deps, pair, states, dry))
        tally.stores = {
          progress: addCounts(tally.stores.progress, moved.counts.progress),
          watchlist: addCounts(tally.stores.watchlist, moved.counts.watchlist),
          blocks: addCounts(tally.stores.blocks, moved.counts.blocks),
          pins: addCounts(tally.stores.pins, moved.counts.pins),
          markers: addCounts(tally.stores.markers, moved.counts.markers),
        }
        if (moved.trickplay === 'renamed') tally.trickplay += 1
        if (moved.trickplay === 'skipped') tally.trickplaySkipped += 1
        if (moved.subtitles === 'renamed') tally.subtitles += 1
        if (moved.subtitles === 'skipped') tally.subtitlesSkipped += 1
        tally.emptyKept += moved.emptyKept
        tally.emptyDeleted += moved.emptyDeleted
        done += 1
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause)
        stoppedAt = pair.arr.id
        logger.error('arr import: pair failed, run stopped', {
          tags: { itemId: pair.arr.id },
          meta: {
            target: pair.target.id,
            done,
            total: plan.pairs.length,
            error,
          },
        })
        break
      }
    }
  }

  const count = (kind: ItemRow['kind']): number =>
    plan.pairs.filter((p) => p.arr.kind === kind).length
  const unmatchedTop = plan.unmatched.filter((skip) => skip.row.topLevel)
  const report: ArrImportReport = {
    mode,
    startedAt,
    finishedAt: deps.now(),
    linked: {
      movies: count('movie'),
      episodes: count('episode'),
      series: count('series'),
    },
    split: {
      count: plan.split.length,
      listed: plan.split.slice(0, ARR_LISTED).map(entryOf),
    },
    unmatched: {
      count: plan.unmatched.length,
      listed: unmatchedTop.slice(0, ARR_LISTED).map(entryOf),
    },
    emptyEpisodesKept: tally.emptyKept,
    emptyEpisodesDeleted: tally.emptyDeleted,
    stores: tally.stores,
    dirsRenamed: dry
      ? { trickplay: null, onlineSubtitles: null }
      : { trickplay: tally.trickplay, onlineSubtitles: tally.subtitles },
    dirsSkipped: dry
      ? { trickplay: null, onlineSubtitles: null }
      : { trickplay: tally.trickplaySkipped, onlineSubtitles: tally.subtitlesSkipped },
    progress: {
      total: plan.pairs.length,
      done: dry ? null : done,
      stoppedAt,
      error,
    },
  }
  logger.info('arr import finished', {
    meta: {
      mode,
      linked: report.linked,
      split: report.split.count,
      unmatched: report.unmatched.count,
      done: report.progress.done,
      total: report.progress.total,
      error,
    },
  })
  return report
}
