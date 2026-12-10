/**
 * Path browsing without a DOM: the contract a folder browser reads from, the breadcrumb of a path,
 * and the codec of a list of paths stored as an array or as one path per line. A web view and a
 * React Native view share it.
 */

export interface PathEntry {
  readonly name: string
  readonly path: string
}

export interface PathListing {
  readonly path: string
  readonly entries: readonly PathEntry[]
  /** `null` when the source cannot tell. */
  readonly freeBytes: number | null
  readonly totalBytes: number | null
}

/** Where a folder browser reads from. A node's disk, a file-manager target, … */
export interface PathSource {
  /** The suggested starting points (real folders at the root, or the allowed roots). */
  roots(): Promise<readonly string[]>
  browse(path: string): Promise<PathListing>
  /** Absent when the source cannot create a folder. */
  createDir?(path: string): Promise<void>
}

export interface PathCrumb {
  readonly label: string
  readonly path: string
}

export type PathListStorage = 'array' | 'lines'

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]?/

function isWindowsPath(path: string): boolean {
  return WINDOWS_DRIVE.test(path)
}

function separatorOf(path: string): '/' | '\\' {
  return isWindowsPath(path) ? '\\' : '/'
}

/** The root of a path: `/` or `C:\`. */
function rootOf(path: string): string {
  return isWindowsPath(path) ? `${path.slice(0, 2)}\\` : '/'
}

function segmentsOf(path: string): readonly string[] {
  const rest = isWindowsPath(path) ? path.slice(2) : path
  return rest.split(/[\\/]+/).filter((part) => part !== '')
}

export function joinPath(base: string, name: string): string {
  const sep = separatorOf(base)
  const trimmed = base.replace(/[\\/]+$/, '')
  return `${trimmed}${sep}${name}`.replace(/^$/, sep)
}

export function pathBreadcrumb(path: string): readonly PathCrumb[] {
  const root = rootOf(path)
  const crumbs: PathCrumb[] = [{ label: root, path: root }]
  let current = root
  for (const segment of segmentsOf(path)) {
    current = joinPath(current, segment)
    crumbs.push({ label: segment, path: current })
  }
  return crumbs
}

export function parentPath(path: string): string {
  const crumbs = pathBreadcrumb(path)
  return crumbs[Math.max(0, crumbs.length - 2)]?.path ?? rootOf(path)
}

/** What a list is stored as. `lines` is split on `\n` only, so an untouched value survives byte for byte. */
export function decodePathList(value: unknown, storage: PathListStorage): readonly string[] {
  if (storage === 'lines') return typeof value === 'string' ? value.split('\n') : []
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

export function encodePathList(list: readonly string[], storage: 'lines'): string
export function encodePathList(list: readonly string[], storage: 'array'): readonly string[]
export function encodePathList(
  list: readonly string[],
  storage: PathListStorage,
): string | readonly string[]
export function encodePathList(
  list: readonly string[],
  storage: PathListStorage,
): string | readonly string[] {
  return storage === 'lines' ? list.join('\n') : [...list]
}

/** The rows an operator sees: no blank line, no surrounding whitespace. */
export function visiblePathRows(list: readonly string[]): readonly string[] {
  return list.map((line) => line.trim()).filter((line) => line !== '')
}

export function appendPath(list: readonly string[], path: string): readonly string[] {
  const rows = visiblePathRows(list)
  const wanted = path.trim()
  return wanted === '' || rows.includes(wanted) ? rows : [...rows, wanted]
}

/** Remove the row at `index` of {@link visiblePathRows}. */
export function removePathAt(list: readonly string[], index: number): readonly string[] {
  return visiblePathRows(list).filter((_, i) => i !== index)
}
