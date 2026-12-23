/**
 * Replace an addon folder with a fully built staged tree, as safely as the
 * platform allows (planning#1449).
 *
 * The staged tree is built beside the target (same filesystem) BEFORE this runs,
 * so the swap itself is two renames: `live -> aside`, then `staged -> live`. A
 * directory rename over a non-empty directory is not one atomic step, so a gap of
 * a few microseconds remains between the two. It is not covered by anything in
 * process (the swap is synchronous, nothing in this process can run inside it);
 * what the design guarantees is that the folder is never missing for longer than
 * that, and never left missing:
 *
 * - a failed first rename (on Windows: a file under the folder is open) moved
 *   nothing, the old copy is intact;
 * - a failed second rename puts the old copy back;
 * - a journal is written before the first rename and removed after the second, so
 *   a process killed in between is repaired by {@link recoverInterruptedSwaps} at
 *   the next boot, according to the swap's intent.
 */
import { randomBytes } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'

/**
 * What the swap is for. `replace`: an install or update - the old copy is the one
 * to fall back to. `restore`: a rollback - the STAGED copy is the good one (the
 * only backup) and the live one is the bad copy.
 */
export type SwapIntent = 'replace' | 'restore'

export interface SwapAddonDirInput {
  /** The addon folder the runners load from. */
  readonly liveDir: string
  /** The completed tree to put there. Consumed (moved) on success. */
  readonly stagedDir: string
  /** Where the replaced copy goes (kept as the backup or swept by the caller). Same filesystem as `liveDir`. */
  readonly asideDir: string
  /** Directory holding the swap journals (`<addonsDir>/.swaps`). */
  readonly journalDir: string
  /** Defaults to `replace`. */
  readonly intent?: SwapIntent
  /** The directory rename. Defaults to `fs.renameSync`; a spec injects a failing one. */
  readonly rename?: (from: string, to: string) => void
}

/** The swap failed AND the old copy could not be put back: the next boot (or an operator) must. */
export class AddonSwapRestoreFailedError extends Error {
  constructor(
    readonly liveDir: string,
    readonly swapError: string,
    readonly restoreError: string,
  ) {
    super(
      `swap of ${liveDir} failed (${swapError}) and the previous copy could not be put back (${restoreError}); the next boot restores it from the journal`,
    )
    this.name = 'AddonSwapRestoreFailedError'
  }
}

const SwapJournalSchema = z.object({
  liveDir: z.string(),
  stagedDir: z.string(),
  asideDir: z.string(),
  intent: z.enum(['replace', 'restore']),
  /** When the swap began (ms). Journals of one folder recover oldest first, whatever their file names or mtimes. */
  at: z.number().default(0),
})
type SwapJournal = z.infer<typeof SwapJournalSchema>

function rmrf(target: string): void {
  fs.rmSync(target, { recursive: true, force: true })
}

/** One journal per swap: two swaps of one folder never share a file. */
function journalPath(journalDir: string, liveDir: string): string {
  const flat = path.resolve(liveDir).replace(/[^A-Za-z0-9._-]+/g, '_')
  return path.join(journalDir, `${flat}.${randomBytes(4).toString('hex')}.json`)
}

/**
 * When `stagedDir` is on another device than `liveDir`, copy it beside `liveDir`
 * first (the original is kept until the swap succeeded).
 */
function placeBeside(stagedDir: string, liveDir: string): string | null {
  const parent = path.dirname(liveDir)
  fs.mkdirSync(parent, { recursive: true })
  if (fs.statSync(stagedDir).dev === fs.statSync(parent).dev) return null
  const beside = path.join(
    parent,
    `.${path.basename(liveDir)}.xdev.${randomBytes(6).toString('hex')}`,
  )
  fs.cpSync(stagedDir, beside, { recursive: true })
  return beside
}

/**
 * Swap `stagedDir` in for `liveDir`. On any failure the old copy is back in
 * place (or never left) and the error is rethrown; when it cannot be put back an
 * {@link AddonSwapRestoreFailedError} is thrown and the journal is kept.
 */
export function swapAddonDir(input: SwapAddonDirInput): void {
  const { liveDir, asideDir, journalDir } = input
  const rename = input.rename ?? fs.renameSync
  const intent = input.intent ?? 'replace'
  const beside = placeBeside(input.stagedDir, liveDir)
  const stagedDir = beside ?? input.stagedDir
  fs.mkdirSync(path.dirname(asideDir), { recursive: true })
  fs.mkdirSync(journalDir, { recursive: true })
  const journal = journalPath(journalDir, liveDir)
  const hadLive = fs.existsSync(liveDir)
  const record: SwapJournal = { liveDir, stagedDir, asideDir, intent, at: Date.now() }
  fs.writeFileSync(journal, JSON.stringify(record))
  if (hadLive) {
    try {
      rename(liveDir, asideDir)
    } catch (err) {
      // Nothing moved. The old copy is intact.
      rmrf(journal)
      if (beside !== null) rmrf(beside)
      throw err
    }
  }
  try {
    rename(stagedDir, liveDir)
  } catch (err) {
    const swapError = err instanceof Error ? err.message : String(err)
    if (hadLive) {
      try {
        if (fs.existsSync(liveDir)) rmrf(liveDir)
        rename(asideDir, liveDir)
      } catch (restoreErr) {
        // The journal stays: the next boot finishes the restore.
        throw new AddonSwapRestoreFailedError(
          liveDir,
          swapError,
          restoreErr instanceof Error ? restoreErr.message : String(restoreErr),
        )
      }
    }
    rmrf(journal)
    if (beside !== null) rmrf(beside)
    throw err
  }
  rmrf(journal)
  if (beside !== null) rmrf(input.stagedDir)
}

/**
 * Repair swaps a killed process left half done. Call once at boot, before any
 * runner starts.
 *
 * A folder without its `package.json` is repaired by the swap's intent:
 * `replace` gets its old copy back (the install manifest is written after the
 * swap, so it still names that version); `restore` (a rollback) promotes the
 * staged copy - the good one - and keeps what was moved aside. A folder that is in
 * place only has its journal dropped, plus the stale staged copy for `replace`
 * (for `restore` the staged copy is the backup and is never deleted here).
 */
export function recoverInterruptedSwaps(journalDir: string, logger: IScopedLogger): void {
  let names: string[]
  try {
    names = fs.readdirSync(journalDir)
  } catch {
    return
  }
  const entries = names.map((name) => {
    const file = path.join(journalDir, name)
    try {
      const parsed = SwapJournalSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf-8')))
      return {
        file,
        journal: parsed.success ? parsed.data : null,
        at: parsed.success ? parsed.data.at : 0,
      }
    } catch {
      return { file, journal: null, at: 0 }
    }
  })
  entries.sort((x, y) => x.at - y.at || x.file.localeCompare(y.file))
  for (const { file, journal } of entries) {
    try {
      if (journal === null) {
        rmrf(file)
        continue
      }
      recoverOne(journal, logger)
      rmrf(file)
    } catch (err) {
      logger.error('addon swap recovery failed - manual recovery may be needed', {
        meta: { journal: file, error: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}

function recoverOne(journal: SwapJournal, logger: IScopedLogger): void {
  const { liveDir, stagedDir, asideDir, intent } = journal
  if (fs.existsSync(path.join(liveDir, 'package.json'))) {
    if (intent === 'replace') rmrf(stagedDir)
    return
  }
  const promote = (from: string, what: string): void => {
    rmrf(liveDir)
    fs.renameSync(from, liveDir)
    logger.warn(`addon swap interrupted by a restart - ${what}`, { meta: { liveDir } })
  }
  if (intent === 'restore') {
    if (fs.existsSync(stagedDir)) promote(stagedDir, 'the restored copy was put in place')
    else if (fs.existsSync(asideDir)) promote(asideDir, 'the copy moved aside was put back')
    return
  }
  if (fs.existsSync(asideDir)) {
    promote(asideDir, 'the previous copy was put back')
    rmrf(stagedDir)
  } else if (fs.existsSync(stagedDir)) {
    promote(stagedDir, 'the new copy was put in place')
  }
}
