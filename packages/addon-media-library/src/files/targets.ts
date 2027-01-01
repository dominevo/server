/**
 * Where a title can go: the configured library folders of its kind, and one folder inside one of
 * them. A client names a library folder by id and a folder by NAME, a single segment: never a path.
 */
import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import type { MediaFolderRefusal } from '@dominevo/types'
import { hashKey } from '../naming.js'
import type { ResolvedSources } from '../settings.js'
import { seriesDirOf } from '../sidecars.js'
import { presenceOf } from './disk.js'

const NAME_MAX_BYTES = 240
const LISTED_MAX = 2_000

export interface LibraryFolder {
  readonly id: string
  readonly path: string
}

/** The configured library folders as paths are compared with them: no slash at the end, each once. */
export const normalRoots = (roots: readonly string[]): readonly string[] => [
  ...new Set(roots.map((root) => root.replace(/\/+$/, '')).filter((root) => root !== '')),
]

export const libraryFoldersOf = (roots: readonly string[]): readonly LibraryFolder[] =>
  normalRoots(roots).map((path) => ({ id: `lf_${hashKey(path)}`, path }))

export type TargetSources = Pick<ResolvedSources, 'folderRoots' | 'videoRoots'>

/** Where a title may be moved or pointed. */
export interface TargetRoots {
  readonly roots: readonly string[]
  /** The video folders: what lies in one is never part of a film or a series. */
  readonly videos: readonly string[]
}

const holds = (folder: string, path: string): boolean =>
  path === folder || path.startsWith(`${folder}${sep}`)

const inVideos = (targets: TargetRoots, path: string): boolean =>
  targets.videos.some((video) => holds(video, path))

/**
 * The one answer to which folders a title may go to: the media folders the scan walks, outside every
 * video folder. A folder the scan does not walk would lose its titles at the next scan.
 */
export function targetRootsOf(sources: TargetSources): TargetRoots {
  const videos = normalRoots(sources.videoRoots ?? [])
  const targets: TargetRoots = { roots: [], videos }
  return {
    videos,
    roots: normalRoots(sources.folderRoots).filter((root) => !inVideos(targets, root)),
  }
}

/** Whether a file at `path`, in the library folder `root`, is one the scan reads for a title. */
export const isTargetPlace = (targets: TargetRoots, root: string, path: string): boolean =>
  targets.roots.includes(root) && !inVideos(targets, path)

/** One segment, visible, and nothing a disk or a person would read as a path. */
export function isFolderName(name: string): boolean {
  return (
    name !== '' &&
    name === name.trim() &&
    !name.startsWith('.') &&
    !/[/\\\p{Cc}]/u.test(name) &&
    Buffer.byteLength(name) <= NAME_MAX_BYTES
  )
}

export interface Target {
  /** The library folder, as configured. */
  readonly root: string
  /** The folder of the title inside it. */
  readonly path: string
  readonly exists: boolean
}

export type Resolved =
  | { readonly ok: true; readonly target: Target }
  | { readonly ok: false; readonly refusal: MediaFolderRefusal }

const no = (refusal: MediaFolderRefusal): Resolved => ({ ok: false, refusal })

/** The folder `name` of the library folder `folderId`: a real folder below it, or not there yet. */
export async function resolveTarget(
  targets: TargetRoots,
  folderId: string,
  name: string,
): Promise<Resolved> {
  const folder = libraryFoldersOf(targets.roots).find((candidate) => candidate.id === folderId)
  if (folder === undefined) return no('unknown-folder')
  if (!isFolderName(name)) return no('bad-name')
  const path = join(folder.path, name)
  if (!isTargetFolder(targets, path)) return no('outside-library')
  try {
    const real = await realpath(folder.path)
    let found
    try {
      found = await lstat(path)
    } catch (error) {
      return (await presenceOf(path)) === 'no'
        ? { ok: true, target: { root: folder.path, path, exists: false } }
        : no('unreadable')
    }
    if (found.isSymbolicLink()) return no('outside-library')
    if (!found.isDirectory()) return no('not-a-folder')
    if (!(await realpath(path)).startsWith(`${real}${sep}`)) return no('outside-library')
    return { ok: true, target: { root: folder.path, path, exists: true } }
  } catch {
    return no('unreadable')
  }
}

/** A folder of a title is not in a video folder, and holds none. */
export const isTargetFolder = (targets: TargetRoots, path: string): boolean =>
  !inVideos(targets, path) && !targets.videos.some((video) => holds(path, video))

/** The folders a library folder holds now, by name; links and hidden folders are not offered. */
export async function foldersIn(root: string): Promise<readonly string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && isFolderName(entry.name))
      .map((entry) => entry.name)
      .toSorted((a, b) => a.localeCompare(b))
      .slice(0, LISTED_MAX)
  } catch {
    return []
  }
}

/** The disk that holds `path`, or the nearest folder above it; `null` when it cannot be told. */
export async function diskOf(path: string): Promise<number | null> {
  for (let at = path; ; at = dirname(at)) {
    try {
      return (await stat(at)).dev
    } catch {
      if (dirname(at) === at) return null
    }
  }
}

/** The folder of the title a file is in: the series folder, or the film's folder. */
export const titleFolderOf = (kind: 'series' | 'movie', path: string): string =>
  kind === 'series' ? seriesDirOf(path) : dirname(path)

/** The name proposed for the title's folder: the one it has, unless it sits loose in a library folder. */
export function suggestedName(
  folders: readonly string[],
  roots: readonly string[],
  title: string,
  year: number | null,
): string {
  const own = folders.find(
    (folder) => !roots.some((root) => root === folder || root.startsWith(`${folder}${sep}`)),
  )
  if (own !== undefined) return basename(own)
  const name = title
    .replace(/[/\\:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
  return `${name.trim()}${year === null ? '' : ` (${year})`}`
}
