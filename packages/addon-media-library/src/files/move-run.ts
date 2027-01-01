/**
 * Moving a title to another folder, one at a time. First every file of another disk is copied to a
 * hidden name and checked, the originals untouched: a stop or a crash there removes those copies and
 * nothing else. Then the last step, which is finished and never undone: each file takes its name, the
 * library looks there, and the original goes.
 */
import { randomUUID } from 'node:crypto'
import { basename, dirname } from 'node:path'
import type { MediaMoveReason, MediaMoveStatus } from '@dominevo/types'
import { type DbScalar, parseRows, queryAll } from '../db.js'
import { ITEMS, type ItemRow, ItemRowSchema } from '../rows.js'
import { account } from './account.js'
import type { BinContext } from './context.js'
import { partPathOf, presenceOf, type RelocationRefusal } from './disk.js'
import { type MoveFileRow, MoveRecords, type MoveRow } from './move-records.js'
import { FREE_MARGIN_BYTES, type MovePlan } from './move-plan.js'
import { stateDeps } from './move.js'
import { repoint } from './repoint.js'
import { Tally } from './tally.js'
import { type Target, titleFolderOf } from './targets.js'
import { stateOf, type Title } from './title.js'

/** How long before a file that is playing is asked about again. */
const PLAY_WAIT_MS = 10_000
/** Time left is told only once this much of a copy has been timed. */
const TIMED_MS = 2_000

interface Running {
  move: MoveRow
  stop: boolean
  step: MediaMoveStatus['step']
  currentFile: string | null
  waiting: boolean
  copyStartedAt: number | null
}

export interface MoveRunner {
  /** The title being moved, if one is. */
  readonly movingItem: () => string | null
  /** Records the move and begins it; `null` when one is already running. Call under the lock. */
  readonly start: (
    userId: string,
    title: Title,
    target: Target,
    plan: MovePlan,
  ) => Promise<string | null>
  readonly status: (moveId?: string) => Promise<MediaMoveStatus | null>
  /** Stops a move that is still copying. */
  readonly stop: (moveId: string) => boolean
  /** At start-up, and on a later pass: undoes an interrupted copy, finishes an interrupted last step. */
  readonly recover: () => Promise<void>
  /** Resolves when nothing is running. */
  readonly settled: () => Promise<void>
}

/** The folders below `root` that the new places need and that are not there yet. */
async function foldersToMake(paths: readonly string[], root: string): Promise<ReadonlySet<string>> {
  const out = new Set<string>()
  for (const path of paths) {
    for (
      let folder = dirname(path);
      folder !== root && !out.has(folder);
      folder = dirname(folder)
    ) {
      if ((await presenceOf(folder)) !== 'no') break
      out.add(folder)
    }
  }
  return out
}

export function createMoveRunner(ctx: BinContext): MoveRunner {
  const { deps } = ctx
  const records = new MoveRecords(deps.db, ctx.invalid)
  let running: Running | null = null
  let work: Promise<void> = Promise.resolve()
  let claimed = false

  const itemRows = async (move: MoveRow): Promise<{ item: ItemRow; rows: ItemRow[] } | null> => {
    const [item] = parseRows(
      ItemRowSchema,
      await deps.db.query(ITEMS, { where: { id: move.itemId }, limit: 1 }),
      ctx.invalid,
    )
    if (item === undefined) return null
    const film: Record<string, DbScalar> =
      item.tmdbId === null ? { id: item.id } : { tmdbId: item.tmdbId }
    const where: Record<string, DbScalar> =
      move.kind === 'series' ? { parentId: item.id, kind: 'episode' } : { ...film, kind: 'movie' }
    const rows = parseRows(
      ItemRowSchema,
      await queryAll(deps.db, ITEMS, 'id', { where }),
      ctx.invalid,
    )
    return { item, rows: move.kind === 'series' ? [...rows, item] : rows }
  }

  /** The folders of the title that hold nothing of it any more, and where it went. */
  const followFolders = async (move: MoveRow, files: readonly MoveFileRow[]): Promise<void> => {
    const held = await itemRows(move)
    if (held === null) return
    const left = new Set(
      held.rows.flatMap((row) =>
        row.filePath === null ? [] : [titleFolderOf(move.kind, row.filePath)],
      ),
    )
    const roots = await deps.roots()
    const folders = new Map(
      files
        .filter((file) => file.origin !== null)
        .map((file) => titleFolderOf(move.kind, file.fromPath))
        .filter((from) => !left.has(from) && !roots.includes(from))
        .map((from) => [from, move.target] as const),
    )
    await repoint(
      deps.db,
      {
        rows: [],
        paths: new Map(),
        files: new Map(),
        folders,
        origins: [],
        leaving: true,
      },
      ctx.invalid,
    )
  }

  const save = async (run: Running, change: Partial<MoveRow>): Promise<void> => {
    run.move = { ...run.move, ...change }
    await records.put(run.move)
  }

  /** Every copy of this move that is not yet in its place, and the folders made for them. */
  const removeParts = async (move: MoveRow, files: readonly MoveFileRow[]): Promise<void> => {
    const roots = await deps.roots()
    for (const file of files) {
      if (file.partPath === null) continue
      await deps.relocation.dropPart(file.partPath, move.id, roots)
    }
    await removeMade(move)
  }

  /** The folders this move made, deepest first; one that holds anything stays. */
  const removeMade = async (move: MoveRow): Promise<void> => {
    for (const folder of move.made.toSorted((a, b) => b.length - a.length)) {
      await deps.relocation.removeEmpty(folder)
    }
  }

  const abort = async (
    run: Running,
    files: readonly MoveFileRow[],
    state: 'stopped' | 'failed' | 'interrupted',
    reason: MediaMoveReason,
  ): Promise<void> => {
    await removeParts(run.move, files)
    await records.closeFiles(run.move.id)
    await save(run, { state, reason })
    deps.logger.info('move to another folder not done', {
      tags: { itemId: run.move.itemId },
      meta: { state, reason, files: run.move.filesTotal, bytes: run.move.bytesTotal },
    })
    await deps.audit.record({
      action: 'files-move',
      actorUserId: run.move.userId,
      subject: { kind: 'item', id: run.move.itemId },
      outcome: state === 'stopped' ? 'skipped' : 'failed',
      reason,
      detail: { files: 0, bytes: 0 },
    })
  }

  /** The copies of the files of another disk; the reason it stopped, or `null`. */
  const copyAll = async (
    run: Running,
    files: readonly MoveFileRow[],
    roots: readonly string[],
  ): Promise<RelocationRefusal | 'space-unreadable' | null> => {
    run.copyStartedAt = deps.now()
    for (const file of files) {
      if (file.partPath === null) continue
      if (run.stop) return 'stopped'
      const free = await deps.relocation.freeBytes(file.partPath)
      if (free === null) return 'space-unreadable'
      if (free < file.sizeBytes + FREE_MARGIN_BYTES) return 'no-space'
      run.step = 'copy'
      run.currentFile = file.name
      await records.putFile({ ...file, state: 'copying' })
      const copied = await deps.relocation.copy({
        from: file.fromPath,
        part: file.partPath,
        root: file.root,
        roots,
        expected: file,
        onBytes: (bytes) => {
          run.move = { ...run.move, bytesDone: run.move.bytesDone + bytes }
        },
        stopped: () => run.stop,
      })
      if (!copied.ok) return copied.refusal
      await records.putFile({ ...file, state: 'copied' })
    }
    return null
  }

  /** Asked again before the originals: they are as they were, and the new places are free. */
  const readyToFinish = async (
    files: readonly MoveFileRow[],
    roots: readonly string[],
  ): Promise<RelocationRefusal | null> => {
    for (const file of files) {
      const original = await checkOriginal(file, roots)
      if (original !== null) return original
      if ((await presenceOf(file.toPath)) !== 'no') return 'target-exists'
      if (file.partPath !== null && (await presenceOf(file.partPath)) !== 'yes') {
        return 'check-failed'
      }
    }
    return null
  }

  const checkOriginal = async (
    file: MoveFileRow,
    roots: readonly string[],
  ): Promise<RelocationRefusal | null> => {
    const checked = await deps.relocation.unchanged(file.fromPath, roots, file)
    return checked.ok ? null : checked.refusal
  }

  /** While the title plays or converts, the file stays where it is; scans are let through. */
  const waitUntilFree = async (
    run: Running | null,
    ids: readonly string[],
    hold: { release: () => void },
  ): Promise<void> => {
    let state = await stateOf(stateDeps(ctx), ids, 0)
    if (state === 'free') return
    hold.release()
    if (run !== null) run.waiting = true
    while (state !== 'free') {
      await deps.wait(PLAY_WAIT_MS)
      state = await stateOf(stateDeps(ctx), ids, 0)
    }
    if (run !== null) run.waiting = false
    hold.release = await deps.holdScans()
  }

  const lookAt = async (move: MoveRow, file: MoveFileRow): Promise<void> => {
    const held = await itemRows(move)
    const video = file.origin !== null
    const paths = new Map(video ? [[file.fromPath, file.toPath]] : [])
    await repoint(
      deps.db,
      {
        rows: held?.rows ?? [],
        paths,
        files: new Map(video ? [] : [[file.fromPath, file.toPath]]),
        folders: new Map(),
        origins: file.origin === null ? [] : [file.origin],
        leaving: true,
      },
      ctx.invalid,
    )
  }

  /**
   * The last step for one file, from wherever a stop left it. `false`: it stays where it was.
   * `attended`: a person is waiting, so a file that plays is waited for.
   */
  const finishOne = async (
    move: MoveRow,
    file: MoveFileRow,
    roots: readonly string[],
    wait: (ids: readonly string[]) => Promise<void>,
  ): Promise<boolean> => {
    const keep = async (reason: string): Promise<boolean> => {
      // A copy goes only while the file it was made from is there.
      if (file.partPath !== null && (await presenceOf(file.fromPath)) === 'yes') {
        await deps.relocation.dropPart(file.partPath, move.id, roots)
      }
      await records.putFile({ ...file, state: 'kept' })
      deps.logger.debug('file not moved', { meta: { name: file.name, reason } })
      return false
    }
    const drop = { original: file.fromPath, placed: file.toPath, roots, expected: file }
    let placed = file.state === 'placed'
    if (file.state === 'placing') {
      // The name was being given: it was, when the name it came from is gone and the file is there.
      placed =
        (await presenceOf(file.partPath ?? file.fromPath)) === 'no' &&
        (await deps.relocation.unchanged(file.toPath, roots, file)).ok
    }
    if (!placed) {
      await records.putFile({ ...file, state: 'placing' })
      const source = file.partPath ?? file.fromPath
      const named = await deps.relocation.place({ from: source, to: file.toPath, root: file.root })
      if (!named.ok) return keep(named.refusal)
      if (file.partPath !== null && named.value === 'linked') {
        await deps.relocation.dropPart(file.partPath, move.id, roots)
      }
      await records.putFile({ ...file, state: 'placed' })
    }
    if (file.origin !== null) await wait([file.origin.itemId])
    if ((await presenceOf(file.fromPath)) === 'yes') {
      const changed = await checkOriginal(file, roots)
      if (changed !== null) {
        // A copy of what the original no longer is goes; the original stays and stays catalogued.
        // Unless the library already looks at the new place: then both stay.
        const held = await itemRows(move)
        if (!held?.rows.some((row) => row.filePath === file.toPath)) {
          await deps.relocation.dropCopy(drop)
        }
        await records.putFile({ ...file, state: 'kept' })
        deps.logger.debug('file not moved', { meta: { name: file.name, reason: changed } })
        return false
      }
    }
    await lookAt(move, file)
    const dropped = await deps.relocation.dropOriginal(drop)
    if (!dropped.ok) {
      deps.logger.warn('an original could not be removed: it is on both disks', {
        tags: { itemId: move.itemId },
        meta: { reason: dropped.refusal },
      })
    }
    await records.putFile({ ...file, state: 'done' })
    return true
  }

  const finish = async (move: MoveRow, run: Running | null): Promise<void> => {
    const hold = { release: await deps.holdScans() }
    let last = move
    try {
      const roots = await deps.roots()
      for (const file of await records.files(move.id)) {
        if (file.state === 'done' || file.state === 'kept') continue
        // A library folder that is not there, or no longer configured, is waited for.
        if (!roots.includes(file.root) || (await presenceOf(file.root)) !== 'yes') continue
        if (run !== null) {
          run.step = 'remove'
          run.currentFile = file.name
        }
        await finishOne(move, file, roots, (ids) => waitUntilFree(run, ids, hold))
      }
      const files = await records.files(move.id)
      if (files.some((file) => file.state !== 'done' && file.state !== 'kept')) {
        deps.logger.warn('the last step of a move is not finished: a later pass goes on', {
          tags: { itemId: move.itemId },
        })
        return
      }
      const done = files.filter((file) => file.state === 'done')
      await followFolders(move, done)
      // Up to the title's own folder, never above it.
      for (const file of done) {
        const stop = dirname(titleFolderOf(move.kind, file.fromPath))
        await deps.relocation.prune(dirname(file.fromPath), [...roots, stop])
      }
      await removeMade(move)
      const kept = files.length - done.length
      last = {
        ...(run?.move ?? move),
        state: 'done',
        reason: kept === 0 ? null : 'some-kept',
        filesDone: done.length,
        filesKept: kept,
      }
      if (run !== null) run.move = last
      await records.put(last)
      await records.closeFiles(move.id)
      const tally = new Tally()
      for (const file of done) tally.add(file.sizeBytes)
      hold.release()
      await account(ctx, {
        operation: 'move',
        userId: move.userId,
        itemId: move.itemId,
        title: move.title,
        done: tally,
        refused: kept,
        meta: {},
      })
    } finally {
      hold.release()
    }
  }

  const perform = async (run: Running): Promise<void> => {
    const roots = await deps.roots()
    const files = await records.files(run.move.id)
    const stopped = await copyAll(run, files, roots)
    if (stopped !== null) {
      await abort(run, files, stopped === 'stopped' ? 'stopped' : 'failed', stopped)
      return
    }
    run.step = 'check'
    run.currentFile = null
    const refusal = run.stop ? 'stopped' : await readyToFinish(files, roots)
    if (refusal !== null) {
      await abort(run, files, refusal === 'stopped' ? 'stopped' : 'failed', refusal)
      return
    }
    await save(run, { state: 'finishing' })
    await finish(run.move, run)
  }

  const launch = (run: Running): void => {
    work = perform(run)
      .catch(async (error: unknown) => {
        // A disk error names the file: that part is said at debug only.
        deps.logger.error('move to another folder failed', { tags: { itemId: run.move.itemId } })
        deps.logger.debug('move to another folder failed', {
          tags: { itemId: run.move.itemId },
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
        // A copy is undone; a last step that broke stays `finishing` and a later pass finishes it.
        if (run.move.state === 'copying') {
          await abort(run, await records.files(run.move.id), 'failed', 'write-failed')
        }
      })
      .catch((error: unknown) => {
        deps.logger.error('the broken move could not be cleared', {
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      })
      .finally(() => {
        running = null
        claimed = false
      })
  }

  const statusOf = (move: MoveRow, run: Running | null): MediaMoveStatus => {
    const elapsed = run?.copyStartedAt == null ? 0 : deps.now() - run.copyStartedAt
    const left = move.bytesTotal - move.bytesDone
    return {
      operationId: move.id,
      itemId: move.itemId,
      title: move.title,
      state: move.state === 'copying' || move.state === 'finishing' ? 'running' : move.state,
      step: run === null ? null : run.step,
      filesDone: move.filesDone,
      filesTotal: move.filesTotal,
      filesKept: move.filesKept,
      bytesDone: move.bytesDone,
      bytesTotal: move.bytesTotal,
      currentFile: run?.currentFile ?? null,
      secondsLeft:
        run?.step === 'copy' && elapsed >= TIMED_MS && move.bytesDone > 0
          ? Math.ceil((left * elapsed) / move.bytesDone / 1000)
          : null,
      waitingForPlayback: run?.waiting ?? false,
      canStop: run !== null && move.state === 'copying',
      reason: move.reason,
    }
  }

  return {
    movingItem: () => running?.move.itemId ?? null,

    start: async (userId, title, target, plan) => {
      if (claimed) return null
      claimed = true
      if ((await records.moves()).some((move) => move.state === 'finishing')) {
        claimed = false
        return null
      }
      const id = `mv_${deps.now().toString(36)}_${randomUUID().slice(0, 8)}`
      const move: MoveRow = {
        id,
        itemId: title.item.id,
        title: title.item.title,
        kind: title.kind,
        userId,
        at: deps.now(),
        state: 'copying',
        reason: null,
        target: target.path,
        filesTotal: plan.files.length,
        filesDone: 0,
        filesKept: 0,
        bytesTotal: plan.copyBytes,
        bytesDone: 0,
        made: [
          ...(await foldersToMake(
            plan.files.map((file) => file.to),
            target.root,
          )),
        ],
      }
      try {
        await records.open(
          move,
          plan.files.map((file, index) => ({
            id: `${id}:${String(index).padStart(5, '0')}`,
            moveId: id,
            name: basename(file.to),
            fromPath: file.from,
            toPath: file.to,
            partPath: file.sameDisk ? null : partPathOf(file.to, id),
            root: target.root,
            sizeBytes: file.sizeBytes,
            mtimeMs: file.mtimeMs,
            state: 'planned' as const,
            origin: file.origin,
          })),
        )
      } catch (error) {
        claimed = false
        throw error
      }
      running = {
        move,
        stop: false,
        step: 'copy',
        currentFile: null,
        waiting: false,
        copyStartedAt: null,
      }
      deps.logger.info('move to another folder started', {
        tags: { itemId: move.itemId },
        meta: { files: move.filesTotal, bytes: plan.totalBytes, copyBytes: plan.copyBytes },
      })
      launch(running)
      return id
    },

    status: async (moveId) => {
      const run = running
      if (run !== null && (moveId === undefined || moveId === run.move.id)) {
        const files = await records.files(run.move.id)
        const done = files.filter((file) => file.state === 'done').length
        return statusOf({ ...run.move, filesDone: Math.max(done, run.move.filesDone) }, run)
      }
      const moves = (await records.moves()).toSorted((a, b) => b.at - a.at)
      const move = moveId === undefined ? moves[0] : moves.find((row) => row.id === moveId)
      return move === undefined ? null : statusOf(move, null)
    },

    stop: (moveId) => {
      if (running === null || running.move.id !== moveId || running.move.state !== 'copying') {
        return false
      }
      running.stop = true
      return true
    },

    recover: async () => {
      if (claimed) return
      claimed = true
      try {
        for (const move of await records.moves()) {
          const run: Running = {
            move,
            stop: false,
            step: 'remove',
            currentFile: null,
            waiting: false,
            copyStartedAt: null,
          }
          if (move.state === 'copying') {
            await abort(run, await records.files(move.id), 'interrupted', 'interrupted')
          } else if (move.state === 'finishing') {
            await finish(move, null)
          }
        }
      } finally {
        claimed = false
      }
    },

    settled: () => work,
  }
}
