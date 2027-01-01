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
import { type Destination, destinationOf } from './destination.js'
import { isOpen, type MoveFileRow, MoveRecords, type MoveRow } from './move-records.js'
import { FREE_MARGIN_BYTES, type MovePlan } from './move-plan.js'
import { stateDeps } from './move.js'
import { clearParts, dropPartOf, removeMade } from './parts.js'
import type { FileVersion } from './origins.js'
import { repoint } from './repoint.js'
import { forgetReplaced, hideCopy } from './replaced.js'
import { Tally } from './tally.js'
import { isTargetPlace, type Target, titleFolderOf } from './targets.js'
import { stateOf, type Title } from './title.js'

/** How long before a file that is playing is asked about again. */
const PLAY_WAIT_MS = 10_000
/** Files whose reason the status carries. */
const KEPT_LISTED_MAX = 50
/** Time left is told only once this much of a copy has been timed. */
const TIMED_MS = 2_000

interface Running {
  move: MoveRow
  stop: boolean
  /** Who asked for the stop. */
  stoppedBy: string | null
  step: MediaMoveStatus['step']
  currentFile: string | null
  waiting: boolean
  copyStartedAt: number | null
}

export interface MoveRunner {
  /** The items of the moves that are not over, whose files nothing else may touch. */
  readonly moving: () => Promise<ReadonlySet<string>>
  /** Records the move and begins it; `null` when one is open. Call under the lock. */
  readonly start: (
    userId: string,
    title: Title,
    target: Target,
    plan: MovePlan,
  ) => Promise<string | null>
  /** `userId`: who asks, so the answer says whether the move is theirs. */
  readonly status: (userId: string, moveId?: string) => Promise<MediaMoveStatus | null>
  /** Stops a copy, or ends a last step that is not advancing. */
  readonly stop: (userId: string, moveId: string) => Promise<boolean>
  /**
   * At start-up, and on a later pass: undoes an interrupted copy, goes on with an interrupted last
   * step. It runs in the background: a caller that must see it over asks `settled`.
   */
  readonly recover: () => void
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

/** The title as the catalogue holds it now. */
interface TitleRows {
  readonly item: ItemRow
  readonly rows: readonly ItemRow[]
}

/** The hold on scans of a last step, given up while a file plays. */
interface ScanHold {
  release: () => void
}

/** What became of one file in the last step; `pending` is tried again later. */
type Finished = 'moved' | 'kept' | 'pending' | 'stopped'

/** `ended`: a run is over, whatever became of it. */
export function createMoveRunner(ctx: BinContext, ended: () => void = () => {}): MoveRunner {
  const { deps } = ctx
  const records = new MoveRecords(deps.db, ctx.invalid)
  let running: Running | null = null
  let work: Promise<void> = Promise.resolve()
  let claimed = false

  const itemRows = async (move: MoveRow): Promise<TitleRows | null> => {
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

  const looksAt = async (move: MoveRow, path: string): Promise<boolean> =>
    (await itemRows(move))?.rows.some((row) => row.filePath === path) === true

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
      { rows: [], paths: new Map(), files: new Map(), folders, origins: [], leaving: true },
      ctx.invalid,
    )
  }

  const save = async (run: Running, change: Partial<MoveRow>): Promise<void> => {
    run.move = { ...run.move, ...change }
    await records.put(run.move)
  }

  /** `copied`: a copy of this move was written there. The records are read as they are now. */
  const destination = async (move: MoveRow, root: string, copied: boolean): Promise<Destination> =>
    destinationOf(ctx, move, await records.files(move.id), root, copied)

  /** Only the person who stopped their own move knows how it ended without being told. */
  const noticeAfter = (run: Running): MoveRow['notice'] =>
    run.stoppedBy === run.move.userId ? 'none' : 'owed'

  const abort = async (
    run: Running,
    state: 'stopped' | 'failed' | 'interrupted',
    reason: MediaMoveReason,
  ): Promise<void> => {
    await save(run, { state, reason, notice: noticeAfter(run), endedAt: deps.now() })
    await clearParts(ctx, records, run.move)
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
  ): Promise<MediaMoveReason | null> => {
    run.copyStartedAt = deps.now()
    for (const file of files) {
      if (file.partPath === null) continue
      if (run.stop) return 'stopped'
      const free = await deps.relocation.freeBytes(file.partPath)
      if (free === null) return 'space-unreadable'
      if (free < file.sizeBytes + FREE_MARGIN_BYTES) return 'no-space'
      run.step = 'copy'
      run.currentFile = file.name
      // Right before a file is opened for writing: another disk under the folder gets nothing.
      const { rootDevice } = run.move
      if (rootDevice !== null && (await deps.relocation.deviceOf(file.root)) !== rootDevice) {
        return 'library-absent'
      }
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

  const checkOriginal = async (
    file: MoveFileRow,
    roots: readonly string[],
  ): Promise<RelocationRefusal | null> => {
    const checked = await deps.relocation.unchanged(file.fromPath, roots, file)
    return checked.ok ? null : checked.refusal
  }

  /** Asked again before the originals: they are as they were, and the new places are free. */
  const readyToFinish = async (
    move: MoveRow,
    files: readonly MoveFileRow[],
    roots: readonly string[],
  ): Promise<MediaMoveReason | null> => {
    const targets = await ctx.targets()
    for (const file of files) {
      if (!isTargetPlace(targets, file.root, file.toPath)) return 'outside-library'
      if (file.partPath !== null && (await destination(move, file.root, true)) === 'absent') {
        return 'library-absent'
      }
      const original = await checkOriginal(file, roots)
      if (original !== null) return original
      if ((await presenceOf(file.toPath)) !== 'no') return 'target-exists'
      if (file.partPath !== null && (await presenceOf(file.partPath)) !== 'yes') {
        return 'check-failed'
      }
    }
    return null
  }

  /**
   * While the title plays or converts, the file stays where it is; scans are let through. `false`:
   * an administrator ended the move meanwhile.
   */
  const waitUntilFree = async (
    run: Running,
    ids: readonly string[],
    hold: ScanHold,
  ): Promise<boolean> => {
    let state = await stateOf(stateDeps(ctx), ids, 0)
    if (state === 'free') return !run.stop
    hold.release()
    run.waiting = true
    while (state !== 'free' && !run.stop) {
      await deps.wait(PLAY_WAIT_MS)
      state = await stateOf(stateDeps(ctx), ids, 0)
    }
    hold.release = await deps.holdScans()
    run.waiting = false
    return !run.stop
  }

  /** The library looks for the file at `to` instead of `from`. */
  const lookFor = async (
    move: MoveRow,
    file: MoveFileRow,
    from: string,
    to: string,
  ): Promise<void> => {
    const held = await itemRows(move)
    const video = file.origin !== null
    const versions = new Map<string, FileVersion>([[from, file]])
    await repoint(
      deps.db,
      {
        rows: held?.rows ?? [],
        paths: new Map(video ? [[from, to]] : []),
        files: new Map(video ? [] : [[from, to]]),
        folders: new Map(),
        origins: file.origin === null ? [] : [{ ...file.origin, path: to }],
        versions,
        leaving: true,
      },
      ctx.invalid,
    )
  }

  const lookAt = (move: MoveRow, file: MoveFileRow): Promise<void> =>
    lookFor(move, file, file.fromPath, file.toPath)

  /** Back to the original; the file at the new place, as this move wrote it, is left out. */
  const lookBack = (move: MoveRow, file: MoveFileRow): Promise<void> =>
    lookFor(move, file, file.toPath, file.fromPath)

  /** The file is counted as not moved, and why is said and kept. */
  const keep = async (
    run: Running,
    file: MoveFileRow,
    reason: MediaMoveReason,
  ): Promise<'kept'> => {
    const said = { name: file.name, reason }
    const known = run.move.keptFiles.some(
      (other) => other.name === said.name && other.reason === said.reason,
    )
    if (!known && run.move.keptFiles.length < KEPT_LISTED_MAX) {
      await save(run, { keptFiles: [...run.move.keptFiles, said] })
    }
    await records.putFile({ ...file, state: 'kept' })
    deps.logger.warn('a file was not moved as a whole', {
      tags: { itemId: run.move.itemId },
      meta: { reason },
    })
    deps.logger.debug('a file was not moved as a whole', {
      tags: { itemId: run.move.itemId },
      meta: { name: file.name, reason },
    })
    return 'kept'
  }

  /**
   * The original stays the file in use: the second copy at the new place is left out of the scan.
   * Only a file this move wrote is left out: `written` says its name was given.
   */
  const hide = async (file: MoveFileRow, written: boolean): Promise<void> => {
    if (file.origin === null) return
    const seen = await deps.relocation.versionOf(file.toPath)
    const ours = seen?.sizeBytes === file.sizeBytes && seen.mtimeMs === file.mtimeMs
    if (!written && !ours) return
    const { sizeBytes, mtimeMs } = seen ?? file
    await hideCopy(
      deps.db,
      { ...file.origin, path: file.fromPath },
      { path: file.toPath, sizeBytes, mtimeMs },
      ctx.invalid,
    )
  }

  /** The last step for one file, from wherever a stop left it. */
  const finishOne = async (
    run: Running,
    file: MoveFileRow,
    roots: readonly string[],
    wait: (ids: readonly string[]) => Promise<boolean>,
  ): Promise<Finished> => {
    const move = run.move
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
      if (!named.ok) {
        await dropPartOf(ctx, move, file, roots)
        return keep(run, file, named.refusal)
      }
      if (file.partPath !== null && named.value === 'linked') {
        await deps.relocation.dropPart(file.partPath, move.id, roots)
      }
      await records.putFile({ ...file, state: 'placed' })
    }
    if (file.origin !== null && !(await wait([file.origin.itemId]))) return 'stopped'
    // Asked after the wait, which may have been long: the disk can have changed under it.
    const disk = await destination(move, file.root, file.partPath !== null)
    if (disk === 'absent') return 'pending'
    // A disk that answers with another number: the copy is read again before the original goes.
    const same =
      disk !== 'renumbered' ||
      file.partPath === null ||
      (await presenceOf(file.fromPath)) !== 'yes' ||
      (await deps.relocation.sameContent(file.toPath, file.fromPath))
    const original = await presenceOf(file.fromPath)
    // The library looks at the new file only once it is seen to be there, whole.
    if ((await deps.relocation.sizeOf(file.toPath)) !== file.sizeBytes) {
      // While the library looks at the new place there is nothing to hide: it is waited for.
      if (original === 'no' || (await looksAt(move, file.toPath))) return 'pending'
      if ((await presenceOf(file.toPath)) !== 'no') await hide(file, true)
      return keep(run, file, 'check-failed')
    }
    if (original === 'yes') {
      const changed = await checkOriginal(file, roots)
      if (changed !== null) {
        // A copy of what the original no longer is goes; the original stays and stays catalogued.
        // Unless the library already looks at the new place: then both stay.
        if (!(await looksAt(move, file.toPath))) {
          await deps.relocation.dropCopy(drop)
          if ((await presenceOf(file.toPath)) !== 'no') await hide(file, true)
        }
        return keep(run, file, changed)
      }
      if (!same) {
        if (await looksAt(move, file.toPath)) await lookBack(move, file)
        else await hide(file, true)
        return keep(run, file, 'check-failed')
      }
    }
    await lookAt(move, file)
    const dropped = await deps.relocation.dropOriginal(drop)
    // The record of the new file leaves the old one out, so it stays one title.
    if (!dropped.ok) return keep(run, file, 'original-not-removed')
    await forgetReplaced(deps.db, file.fromPath, ctx.invalid)
    await records.putFile({ ...file, state: 'done' })
    return 'moved'
  }

  /** The history, the log and the records of a move whose last step is over. */
  const conclude = async (
    run: Running,
    files: readonly MoveFileRow[],
    state: 'done' | 'failed',
    reason: MediaMoveReason | null,
  ): Promise<void> => {
    const done = files.filter((file) => file.state === 'done')
    const kept = files.length - done.length
    run.move = {
      ...run.move,
      state,
      reason,
      filesDone: done.length,
      filesKept: kept,
      notice: noticeAfter(run),
      endedAt: deps.now(),
    }
    await records.put(run.move)
    await clearParts(ctx, records, run.move)
    const tally = new Tally()
    for (const file of done) tally.add(file.sizeBytes)
    await account(ctx, {
      operation: 'move',
      userId: run.move.userId,
      itemId: run.move.itemId,
      title: run.move.title,
      done: tally,
      refused: kept,
      kept,
      meta: { state },
    })
  }

  /**
   * The new place of a file cannot be seen and its original is confirmed where it was: the library
   * goes back to it. Never for a video the library does not look at yet.
   */
  const returnIfUnseen = async (
    move: MoveRow,
    file: MoveFileRow,
    roots: readonly string[],
  ): Promise<boolean> => {
    // Only a file this move may have pointed the library at: its name was given, or was being given.
    if (file.state !== 'placing' && file.state !== 'placed') return false
    if (file.origin !== null && !(await looksAt(move, file.toPath))) return false
    const seen =
      isTargetPlace(await ctx.targets(), file.root, file.toPath) &&
      (await destination(move, file.root, file.partPath !== null)) !== 'absent' &&
      (await deps.relocation.sizeOf(file.toPath)) === file.sizeBytes
    if (seen || !(await deps.relocation.unchanged(file.fromPath, roots, file)).ok) return false
    await lookBack(move, file)
    return true
  }

  /**
   * Ends a last step where it stands: what the library already looks at stays there when it can be
   * seen, the rest stays where it was, and no original is deleted.
   */
  const endHere = async (run: Running): Promise<void> => {
    const roots = await deps.roots()
    for (const file of await records.files(run.move.id)) {
      if (file.state === 'done' || file.state === 'kept') continue
      if (await returnIfUnseen(run.move, file, roots)) {
        await keep(run, file, 'ended')
        continue
      }
      const original = await presenceOf(file.fromPath)
      if (await looksAt(run.move, file.toPath)) {
        if (original !== 'no') await keep(run, file, 'original-not-removed')
        else await records.putFile({ ...file, state: 'done' })
      } else if (original === 'no' && (await presenceOf(file.toPath)) === 'yes') {
        // Its name was changed already: that is where the file is.
        await lookAt(run.move, file)
        await forgetReplaced(deps.db, file.fromPath, ctx.invalid)
        await records.putFile({ ...file, state: 'done' })
      } else {
        if (file.state === 'placing' || file.state === 'placed') {
          await hide(file, file.state === 'placed')
        }
        await keep(run, file, 'ended')
      }
    }
    const files = await records.files(run.move.id)
    await followFolders(
      run.move,
      files.filter((file) => file.state === 'done'),
    )
    await conclude(run, files, 'failed', 'ended')
  }

  const finish = async (run: Running): Promise<void> => {
    const hold = { release: await deps.holdScans() }
    try {
      const roots = await deps.roots()
      let waitingFor: MediaMoveReason | null = null
      for (const file of await records.files(run.move.id)) {
        if (run.stop) break
        if (file.state === 'done' || file.state === 'kept') continue
        // A library folder that is not there, or no longer one a title may go to, is waited for.
        if (!isTargetPlace(await ctx.targets(), file.root, file.toPath)) {
          waitingFor = 'outside-library'
          continue
        }
        const disk = roots.includes(file.root)
          ? await destination(run.move, file.root, file.partPath !== null)
          : 'absent'
        if (disk === 'absent') {
          waitingFor = 'library-absent'
          continue
        }
        run.step = 'remove'
        run.currentFile = file.name
        const result = await finishOne(run, file, roots, (ids) => waitUntilFree(run, ids, hold))
        if (result === 'stopped') break
        if (result === 'pending') waitingFor = 'check-failed'
      }
      if (run.stop) {
        await endHere(run)
        return
      }
      const files = await records.files(run.move.id)
      if (files.some((file) => file.state !== 'done' && file.state !== 'kept')) {
        await save(run, { reason: waitingFor ?? 'write-failed' })
        deps.logger.warn('the last step of a move is not finished: a later pass goes on', {
          tags: { itemId: run.move.itemId },
          meta: { reason: run.move.reason },
        })
        return
      }
      const done = files.filter((file) => file.state === 'done')
      await followFolders(run.move, done)
      // Up to the title's own folder, never above it.
      for (const file of done) {
        const stop = dirname(titleFolderOf(run.move.kind, file.fromPath))
        await deps.relocation.prune(dirname(file.fromPath), [...roots, stop])
      }
      await removeMade(ctx, run.move)
      await conclude(run, files, 'done', done.length === files.length ? null : 'some-kept')
    } finally {
      hold.release()
    }
  }

  const perform = async (run: Running): Promise<void> => {
    const roots = await deps.roots()
    const files = await records.files(run.move.id)
    const stopped = await copyAll(run, files, roots)
    if (stopped !== null) {
      await abort(run, stopped === 'stopped' ? 'stopped' : 'failed', stopped)
      return
    }
    run.step = 'check'
    run.currentFile = null
    const refusal = run.stop ? 'stopped' : await readyToFinish(run.move, files, roots)
    if (refusal !== null) {
      await abort(run, refusal === 'stopped' ? 'stopped' : 'failed', refusal)
      return
    }
    await save(run, { state: 'finishing' })
    await finish(run)
  }

  const runOf = (move: MoveRow, step: Running['step']): Running => ({
    move,
    stop: false,
    stoppedBy: null,
    step,
    currentFile: null,
    waiting: false,
    copyStartedAt: null,
  })

  /** A step that threw: a copy is undone; a last step stays `finishing` and a later pass goes on. */
  const broke = async (run: Running, error: unknown): Promise<void> => {
    // A disk error names the file: that part is said at debug only.
    deps.logger.error('move to another folder failed', { tags: { itemId: run.move.itemId } })
    deps.logger.debug('move to another folder failed', {
      tags: { itemId: run.move.itemId },
      meta: { error: error instanceof Error ? error.message : String(error) },
    })
    if (run.move.state === 'copying') {
      await abort(run, 'failed', 'write-failed')
    } else if (run.move.state === 'finishing') {
      await save(run, { reason: 'write-failed' })
    }
  }

  const launch = (task: () => Promise<void>): void => {
    claimed = true
    work = task()
      .catch((error: unknown) => {
        deps.logger.error('the broken move could not be cleared', {
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      })
      .finally(() => {
        running = null
        claimed = false
        ended()
      })
  }

  const guarded = async (run: Running, step: (run: Running) => Promise<void>): Promise<void> => {
    running = run
    try {
      await step(run)
    } catch (error) {
      await broke(run, error)
    }
  }

  /** An interrupted copy is undone, a last step goes on, copies left behind are removed. */
  const resume = async (): Promise<void> => {
    for (const move of await records.moves()) {
      if (move.state === 'copying') {
        await abort(runOf(move, 'copy'), 'interrupted', 'interrupted')
      } else if (move.state === 'finishing') {
        await guarded(runOf(move, 'remove'), finish)
        running = null
      } else if ((await records.files(move.id)).length > 0) {
        await clearParts(ctx, records, move)
      }
    }
  }

  const statusOf = (move: MoveRow, run: Running | null, userId: string): MediaMoveStatus => {
    const elapsed = run?.copyStartedAt == null ? 0 : deps.now() - run.copyStartedAt
    const left = move.bytesTotal - move.bytesDone
    return {
      operationId: move.id,
      startedByYou: move.userId === userId,
      itemId: move.itemId,
      title: move.title,
      state: move.state === 'copying' || move.state === 'finishing' ? 'running' : move.state,
      // A last step left pending has no run, and is still the last step.
      step: move.state === 'finishing' ? 'remove' : (run?.step ?? null),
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
      canStop:
        move.state === 'copying'
          ? run !== null
          : move.state === 'finishing' && (run?.waiting ?? true),
      // While a pass works, why an earlier one waited is not what is happening now.
      reason: run !== null && isOpen(move) ? null : move.reason,
      keptFiles: [...move.keptFiles],
    }
  }

  return {
    moving: async () => {
      const ids = new Set<string>()
      for (const move of (await records.moves()).filter(isOpen)) {
        ids.add(move.itemId)
        for (const { origin } of await records.files(move.id)) {
          if (origin === null) continue
          ids.add(origin.itemId)
          if (origin.seriesId !== null) ids.add(origin.seriesId)
        }
      }
      return ids
    },

    start: async (userId, title, target, plan) => {
      if (claimed) return null
      claimed = true
      let run: Running
      try {
        if ((await records.moves()).some(isOpen)) {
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
          rootDevice: await deps.relocation.deviceOf(target.root),
          keptFiles: [],
          notice: 'none',
          endedAt: null,
        }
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
        run = runOf(move, 'copy')
      } catch (error) {
        claimed = false
        throw error
      }
      deps.logger.info('move to another folder started', {
        tags: { itemId: run.move.itemId },
        meta: { files: run.move.filesTotal, bytes: plan.totalBytes, copyBytes: plan.copyBytes },
      })
      launch(() => guarded(run, perform))
      return run.move.id
    },

    status: async (userId, moveId) => {
      const moves = async (): Promise<MoveRow | undefined> => {
        const all = (await records.moves()).toSorted((a, b) => b.at - a.at)
        return moveId === undefined ? all[0] : all.find((row) => row.id === moveId)
      }
      const run =
        running !== null && (moveId ?? running.move.id) === running.move.id ? running : null
      const move = run?.move ?? (await moves())
      if (move === undefined) return null
      if (run === null && move.state !== 'finishing') return statusOf(move, null, userId)
      const files = await records.files(move.id)
      const count = (state: MoveFileRow['state']): number =>
        files.filter((file) => file.state === state).length
      // A move that ended a moment ago has its totals, and no records left to count.
      if (!isOpen(move)) return statusOf(move, run, userId)
      return statusOf(
        {
          ...move,
          // Until the last step no file has moved yet: what is counted is the copies made.
          filesDone:
            move.state === 'finishing' ? Math.max(count('done'), move.filesDone) : count('copied'),
          filesKept: Math.max(count('kept'), move.filesKept),
        },
        run,
        userId,
      )
    },

    stop: async (userId, moveId) => {
      const run = running
      if (run !== null) {
        const stoppable =
          run.move.id === moveId &&
          (run.move.state === 'copying' || (run.move.state === 'finishing' && run.waiting))
        if (stoppable) {
          run.stop = true
          run.stoppedBy = userId
        }
        return stoppable
      }
      if (claimed) return false
      claimed = true
      // Once launched, the run gives the claim back; until then this call does, whatever it meets.
      let launched = false
      try {
        const move = (await records.moves()).find((row) => row.id === moveId)
        if (move?.state !== 'finishing') return false
        launch(() => guarded({ ...runOf(move, 'remove'), stop: true, stoppedBy: userId }, finish))
        launched = true
        await work
        return true
      } finally {
        if (!launched) claimed = false
      }
    },

    recover: () => {
      if (claimed) return
      launch(resume)
    },

    settled: () => work,
  }
}
