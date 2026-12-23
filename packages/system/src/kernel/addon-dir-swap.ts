/**
 * Replace an addon folder with a fully built staged tree, as safely as the
 * platform allows (planning#1449).
 *
 * The staged tree is built beside the target (same filesystem) BEFORE this runs,
 * so the swap is two renames: `live -> aside`, then `staged -> live`. A
 * directory rename over a non-empty directory is not one atomic step, so a gap
 * of a few microseconds remains between the two (on Windows the first rename
 * also fails while a file under the folder is open - that case fails BEFORE
 * anything moved, leaving the old copy in place). The gap is covered, not
 * removed:
 *
 * - the {@link AddonSwapGate} is held across both renames, so a runner start
 *   waits instead of reading a missing `package.json`;
 * - a failed second rename puts the old copy back, so the folder is never left
 *   missing, and the gate is released in `finally`;
 * - a journal file is written before the first rename and removed after the
 *   second, so a process killed in between is repaired by
 *   {@link recoverInterruptedSwaps} at the next boot.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomBytes } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { type AddonSwapGate, addonSwapGate } from './addon-swap-gate.js'

export interface SwapAddonDirInput {
  /** The addon folder the runners load from. */
  readonly liveDir: string
  /** The completed tree to put there. Consumed (moved) on success. */
  readonly stagedDir: string
  /** Where the replaced copy goes (kept as the backup or swept by the caller). Same filesystem as `liveDir`. */
  readonly asideDir: string
  /** Directory holding the swap journals (`<addonsDir>/.swaps`). */
  readonly journalDir: string
  readonly gate?: AddonSwapGate
  /** The directory rename. Defaults to `fs.renameSync`; a spec injects a failing one. */
  readonly rename?: (from: string, to: string) => void
}

interface SwapJournal {
  readonly liveDir: string
  readonly stagedDir: string
  readonly asideDir: string
}

function isSwapJournal(value: unknown): value is SwapJournal {
  if (typeof value !== 'object' || value === null) return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec['liveDir'] === 'string' &&
    typeof rec['stagedDir'] === 'string' &&
    typeof rec['asideDir'] === 'string'
  )
}

function rmrf(target: string): void {
  fs.rmSync(target, { recursive: true, force: true })
}

function journalPath(journalDir: string, liveDir: string): string {
  return path.join(journalDir, `${path.resolve(liveDir).replace(/[^A-Za-z0-9._-]+/g, '_')}.json`)
}

/** When `stagedDir` is on another device than `liveDir`, copy it beside `liveDir` first. */
function placeBeside(stagedDir: string, liveDir: string): { dir: string; copied: boolean } {
  const parent = path.dirname(liveDir)
  fs.mkdirSync(parent, { recursive: true })
  if (fs.statSync(stagedDir).dev === fs.statSync(parent).dev)
    return { dir: stagedDir, copied: false }
  const beside = path.join(
    parent,
    `.${path.basename(liveDir)}.xdev.${randomBytes(6).toString('hex')}`,
  )
  fs.cpSync(stagedDir, beside, { recursive: true })
  rmrf(stagedDir)
  return { dir: beside, copied: true }
}

/**
 * Swap `stagedDir` in for `liveDir`. On any failure the old copy is back in
 * place (or never left) and the error is rethrown.
 */
export function swapAddonDir(input: SwapAddonDirInput): void {
  const { liveDir, asideDir, journalDir } = input
  const gate = input.gate ?? addonSwapGate
  const rename = input.rename ?? fs.renameSync
  const placed = placeBeside(input.stagedDir, liveDir)
  const stagedDir = placed.dir
  fs.mkdirSync(path.dirname(asideDir), { recursive: true })
  fs.mkdirSync(journalDir, { recursive: true })
  const journal = journalPath(journalDir, liveDir)
  const ticket = gate.begin(liveDir)
  try {
    const hadLive = fs.existsSync(liveDir)
    const record: SwapJournal = { liveDir, stagedDir, asideDir }
    fs.writeFileSync(journal, JSON.stringify(record))
    if (hadLive) {
      try {
        rename(liveDir, asideDir)
      } catch (err) {
        // Nothing moved (on Windows: a file under the folder is open). The old copy is intact.
        rmrf(journal)
        throw err
      }
    }
    try {
      rename(stagedDir, liveDir)
    } catch (err) {
      if (hadLive) {
        if (fs.existsSync(liveDir)) rmrf(liveDir)
        rename(asideDir, liveDir)
      }
      rmrf(journal)
      throw err
    }
    rmrf(journal)
  } finally {
    ticket.end()
  }
}

/**
 * Repair swaps a killed process left half done. Call once at boot, before any
 * runner starts. A folder without its `package.json` gets its old copy back
 * (the manifest still names that version: it is written after the swap); a
 * folder that is in place only has its journal and stale staged copy dropped.
 */
export function recoverInterruptedSwaps(journalDir: string, logger: IScopedLogger): void {
  let names: string[]
  try {
    names = fs.readdirSync(journalDir)
  } catch {
    return
  }
  for (const name of names) {
    const file = path.join(journalDir, name)
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'))
      if (!isSwapJournal(parsed)) {
        rmrf(file)
        continue
      }
      const liveOk = fs.existsSync(path.join(parsed.liveDir, 'package.json'))
      if (liveOk) {
        rmrf(parsed.stagedDir)
      } else if (fs.existsSync(parsed.asideDir)) {
        rmrf(parsed.liveDir)
        fs.renameSync(parsed.asideDir, parsed.liveDir)
        rmrf(parsed.stagedDir)
        logger.warn('addon swap interrupted by a restart - the previous copy was put back', {
          meta: { liveDir: parsed.liveDir },
        })
      } else if (fs.existsSync(parsed.stagedDir)) {
        rmrf(parsed.liveDir)
        fs.renameSync(parsed.stagedDir, parsed.liveDir)
        logger.warn('addon swap interrupted by a restart - the new copy was put in place', {
          meta: { liveDir: parsed.liveDir },
        })
      }
      rmrf(file)
    } catch (err) {
      logger.error('addon swap recovery failed - manual recovery may be needed', {
        meta: { journal: file, error: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}
