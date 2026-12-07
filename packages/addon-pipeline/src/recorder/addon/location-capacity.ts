/**
 * Volume capacity for one recordings location root.
 *
 * `statfs` is the only thing in `recording.getStorageUsage` that can answer
 * "is the disk full?" — the indexed byte total answers "how much of it is
 * footage", which is a different question and a much smaller number on a
 * shared array.
 *
 * The failure is modelled, not swallowed. A recordings root on a network share
 * that stops responding returns nulls, and the reason travels back with them so
 * the caller can log it against the location: a bare `catch {}` here made a dead
 * NAS and a filesystem with no capacity notion produce byte-identical payloads
 * and not one log line.
 *
 * A class subtree that does not exist yet (a fresh install: nothing has been
 * recorded, so nothing has created `<mediaRoot>/recordings`) is NOT a failed
 * volume. A directory can only be created on the filesystem of its parent, so
 * `statfs` of the nearest EXISTING ancestor answers for the subtree — and
 * `statfs` reports the filesystem, not the directory. The climb stops at the
 * FLOOR: the location's configured root (`config.basePath`). A floor that is
 * itself missing is a mount that did not come up, and climbing past it would
 * report the container's own disk as this location's — so it stays unknown
 * with the original error. Only ENOENT climbs; any other failure (EIO, EACCES,
 * an unreachable share) stays unknown with its reason (D393).
 */
import path from 'node:path'

/** Free/total bytes on a location's volume, or why they are unknown. */
export interface LocationCapacity {
  readonly availableBytes: number | null
  readonly totalBytes: number | null
  /** Why capacity is unknown. Absent when the volume answered. */
  readonly error?: string
}

/** The three `statfs` fields capacity is derived from (`node:fs` StatsFs). */
export interface StatfsResult {
  readonly bsize: number
  readonly bavail: number
  readonly blocks: number
}

export type StatfsFn = (root: string) => Promise<StatfsResult>

/** Human-readable failure text for a thrown value of unknown shape. */
function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

/** Is `candidate` the floor or a directory under it? */
function atOrUnder(floor: string, candidate: string): boolean {
  const prefix = floor.endsWith(path.sep) ? floor : floor + path.sep
  return candidate === floor || candidate.startsWith(prefix)
}

/**
 * `statfs` of `root`, or of its nearest existing ancestor when `root` itself is
 * missing — but NEVER above `floor` (default: `root`, i.e. no climb; a floor
 * that does not contain `root` also means no climb). Returns where it measured.
 * Throws the ORIGINAL error when nothing between `root` and `floor` exists, and
 * any non-ENOENT error as it came.
 */
export async function statfsAtNearestExisting(
  root: string,
  statfs: StatfsFn,
  floor: string = root,
): Promise<{ readonly result: StatfsResult; readonly measuredAt: string }> {
  const bound = atOrUnder(floor, root) ? floor : root
  let current = root
  let original: unknown = null
  for (;;) {
    try {
      return { result: await statfs(current), measuredAt: current }
    } catch (err: unknown) {
      if (!isEnoent(err)) throw err
      original ??= err
      const parent = path.dirname(current)
      if (current === bound || parent === current || !atOrUnder(bound, parent)) throw original
      current = parent
    }
  }
}

/**
 * Free + total bytes on the volume backing `root`, climbing no higher than
 * `floor`. `onAncestor` is told where it measured when `root` itself was
 * missing, so the caller can say so once.
 *
 * Never throws: an unreachable volume is one degraded ROW, not a failed
 * `getStorageUsage` — a NAS that stops answering must not blank the capacity of
 * every other disk on the node.
 */
export async function readLocationCapacity(
  root: string,
  statfs: StatfsFn,
  floor: string = root,
  onAncestor?: (measuredAt: string) => void,
): Promise<LocationCapacity> {
  try {
    const { result: st, measuredAt } = await statfsAtNearestExisting(root, statfs, floor)
    if (measuredAt !== root) onAncestor?.(measuredAt)
    return { availableBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize }
  } catch (err: unknown) {
    return { availableBytes: null, totalBytes: null, error: reasonOf(err) }
  }
}
