/**
 * Storage-location markers on mounts outside the data dir. The recorder reads
 * `.dominevo-location` (`LOCATION_MARKER_FILE`); a root on another disk still
 * carries `.camstack-location`. The roots come from the storage locations in
 * the settings database (`config.basePath`). Apply COPIES the old marker to the
 * new name and keeps the old one (the rollback path; the cleanup removes it).
 */
import { constants, copyFileSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

const OLD_MARKER = '.camstack-location'
const NEW_MARKER = '.dominevo-location'

const LocationBodySchema = z.looseObject({ config: z.looseObject({ basePath: z.string().min(1) }) })

/** The absolute `basePath` of every storage location in the settings database. */
export function storageRootsIn(db: DatabaseSync, dataRoot: string): string[] {
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r) => r['name'])
  if (!names.includes('records') || !names.includes('_record_kinds')) return []
  const rows = db
    .prepare(
      "SELECT json(r.data) AS data FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id WHERE k.owner = 'storage-orchestrator' AND k.kind = 'locations'",
    )
    .all()
  const roots = new Set<string>()
  for (const row of rows) {
    const data = row['data']
    if (typeof data !== 'string') continue
    try {
      const body = LocationBodySchema.safeParse(JSON.parse(data))
      if (body.success) roots.add(path.resolve(dataRoot, body.data.config.basePath))
    } catch {
      continue
    }
  }
  return [...roots].toSorted()
}

export interface UnreachableRoot {
  readonly path: string
  readonly reason: string
}

export interface MarkerPlan {
  /** Every root the locations name. */
  readonly roots: readonly string[]
  readonly toCopy: readonly string[]
  readonly alreadyDone: readonly string[]
  /** Reachable, but no old marker: nothing to carry over. */
  readonly noOldMarker: readonly string[]
  readonly unreachable: readonly UnreachableRoot[]
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** `covered` roots (the data dir and the operator's extraRoots) are renamed by the file step instead. */
export function planMarkers(roots: readonly string[], covered: readonly string[]): MarkerPlan {
  const toCopy: string[] = []
  const alreadyDone: string[] = []
  const noOldMarker: string[] = []
  const unreachable: UnreachableRoot[] = []
  for (const root of roots.filter((r) => !covered.includes(r))) {
    if (!isDir(root)) {
      unreachable.push({
        path: root,
        reason: 'not reachable from this host (not mounted, or not a directory)',
      })
    } else if (existsSync(path.join(root, NEW_MARKER))) alreadyDone.push(root)
    else if (existsSync(path.join(root, OLD_MARKER))) toCopy.push(root)
    else noOldMarker.push(root)
  }
  return { roots, toCopy, alreadyDone, noOldMarker, unreachable }
}

export interface MarkerApplyResult {
  readonly copied: readonly string[]
  readonly alreadyDone: readonly string[]
  readonly noOldMarker: readonly string[]
  /** Unreachable at plan time, or a copy that failed (read-only mount, permissions). Never an error. */
  readonly unreachable: readonly UnreachableRoot[]
}

export function applyMarkers(plan: MarkerPlan): MarkerApplyResult {
  const copied: string[] = []
  const unreachable: UnreachableRoot[] = [...plan.unreachable]
  for (const root of plan.toCopy) {
    try {
      copyFileSync(
        path.join(root, OLD_MARKER),
        path.join(root, NEW_MARKER),
        constants.COPYFILE_EXCL,
      )
      copied.push(root)
    } catch (error) {
      unreachable.push({
        path: root,
        reason: `the marker could not be copied: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }
  return { copied, alreadyDone: plan.alreadyDone, noOldMarker: plan.noOldMarker, unreachable }
}
