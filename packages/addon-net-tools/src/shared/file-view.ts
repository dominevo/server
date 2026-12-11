/**
 * file-view — what a listing row DOES, in one place for both clients (the admin page and the viewer app):
 * the order of rows, what a tap on a row means, what the info sheet says, and how a connection test reads.
 * Pure and dependency-free (the viewer bundle imports it), so a spec drives every branch.
 */

export interface FileLike {
  readonly name: string
  readonly kind: 'folder' | 'file' | 'link' | 'other'
  readonly size: number | null
  readonly modifiedAt: number | null
  readonly permissions?: string | null | undefined
}

// ── Sorting ─────────────────────────────────────────────────────────────────

export type FileSortKey = 'name' | 'size' | 'modified'
export const FILE_SORT_KEYS: readonly FileSortKey[] = ['name', 'size', 'modified']

export interface FileSort {
  readonly key: FileSortKey
  readonly dir: 'asc' | 'desc'
}

export const DEFAULT_FILE_SORT: FileSort = { key: 'name', dir: 'asc' }

const byName = (a: FileLike, b: FileLike): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })

/** A value the server did not give sorts after every known one, in either direction (D393). */
function byNullable(a: number | null, b: number | null, dir: 'asc' | 'desc'): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return dir === 'asc' ? a - b : b - a
}

/**
 * Folders first, whatever the column and the direction; inside each group the rows follow `sort`, ties
 * fall to the name (ascending). Returns a new array.
 */
export function sortFiles<T extends FileLike>(rows: readonly T[], sort: FileSort): readonly T[] {
  return rows.toSorted((a, b) => {
    const aFolder = a.kind === 'folder'
    if (aFolder !== (b.kind === 'folder')) return aFolder ? -1 : 1
    const primary =
      sort.key === 'name'
        ? sort.dir === 'asc'
          ? byName(a, b)
          : byName(b, a)
        : sort.key === 'size'
          ? byNullable(a.size, b.size, sort.dir)
          : byNullable(a.modifiedAt, b.modifiedAt, sort.dir)
    return primary !== 0 ? primary : byName(a, b)
  })
}

/** Pick a sort key: the same key flips the direction, another key starts ascending. */
export function nextFileSort(current: FileSort, key: FileSortKey): FileSort {
  return current.key === key
    ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: 'asc' }
}

// ── What a tap on a row means ───────────────────────────────────────────────

export type RowAction = 'open-folder' | 'download' | 'info'

/**
 * The one meaning of "the row", shared by its name, the rest of the row and a keyboard press: a folder
 * opens, a file downloads where a download exists, and anything else (a file on a build that cannot
 * download, a link, a special file) shows its info rather than doing nothing.
 */
export function rowAction(row: FileLike, canDownload: boolean): RowAction {
  if (row.kind === 'folder') return 'open-folder'
  if (row.kind === 'file' && canDownload) return 'download'
  return 'info'
}

// ── Item info ───────────────────────────────────────────────────────────────

export interface FileInfo {
  readonly name: string
  /** Share-relative path with a leading slash. */
  readonly path: string
  readonly kind: FileLike['kind']
  readonly size: number | null
  readonly modifiedAt: number | null
  readonly permissions: string | null
}

export function entryPath(dir: string, name: string): string {
  const parts = [...dir.split('/'), name].filter((part) => part.length > 0)
  return `/${parts.join('/')}`
}

export function fileInfoOf(entry: FileLike, dir: string): FileInfo {
  return {
    name: entry.name,
    path: entryPath(dir, entry.name),
    kind: entry.kind,
    // A folder has no size of its own: it is never shown as 0 (D393).
    size: entry.kind === 'folder' ? null : entry.size,
    modifiedAt: entry.modifiedAt,
    permissions: entry.permissions ?? null,
  }
}

/** What counting a folder's items on demand answered. */
export type FolderCount =
  | { readonly state: 'counting' }
  | { readonly state: 'counted'; readonly items: number }
  | { readonly state: 'refused'; readonly reason: string }

interface ListingLike {
  readonly kind: string
  readonly entries?: readonly unknown[]
  readonly reason?: string
}

/** One extra list of the folder, read as a count; a refusal keeps its reason, never a silent 0. */
export function folderCountOf(result: ListingLike): FolderCount {
  if (result.kind === 'listed' && result.entries !== undefined)
    return { state: 'counted', items: result.entries.length }
  return { state: 'refused', reason: result.reason ?? 'failed' }
}

// ── Connection test ─────────────────────────────────────────────────────────

export interface TestStepLike {
  readonly step: 'reach' | 'host-key' | 'sign-in'
  readonly outcome: 'ok' | 'failed' | 'skipped'
  readonly reason: string | null
  readonly detail: string | null
}

export type StepTone = 'success' | 'warning' | 'danger' | 'muted'

/** `host-key-unknown` is the trust-on-first-use moment, not a fault: it reads as a warning. */
export function stepTone(step: TestStepLike): StepTone {
  if (step.outcome === 'ok') return 'success'
  if (step.outcome === 'skipped') return 'muted'
  return step.reason === 'host-key-unknown' ? 'warning' : 'danger'
}

export type TestVerdict = 'passed' | 'needs-attention' | 'failed'

/** The whole test in one word: all ok, only an unconfirmed key stands in the way, or a real failure. */
export function testVerdict(steps: readonly TestStepLike[]): TestVerdict {
  const failures = steps.filter((s) => s.outcome === 'failed')
  if (failures.length === 0 && steps.every((s) => s.outcome === 'ok')) return 'passed'
  if (failures.length > 0 && failures.every((s) => s.reason === 'host-key-unknown'))
    return 'needs-attention'
  return 'failed'
}

/** The step that explains a failed test: the first one that failed. */
export function firstFailure<T extends TestStepLike>(steps: readonly T[]): T | null {
  return steps.find((s) => s.outcome === 'failed') ?? null
}
