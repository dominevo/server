/** What a move of a title to another folder would take, and everything that forbids it. */
import { lstat, realpath } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'
import type { MediaFolderRefusal, MediaMoveFileRefusal } from '@dominevo/types'
import { VIDEO_EXTENSIONS } from '../folder-walker.js'
import type { ItemRow } from '../rows.js'
import type { BinContext } from './context.js'
import { checkLibraryFile, type DiskIo, presenceOf } from './disk.js'
import { isManagedElsewhere, originOf } from './identity.js'
import { stateDeps } from './move.js'
import type { OriginRow } from './origins.js'
import { type Target, titleFolderOf } from './targets.js'
import { companionsWith, stateOf, type Title } from './title.js'

/** Room left free on a disk a copy goes to. */
export const FREE_MARGIN_BYTES = 512 * 1024 * 1024

export interface PlannedFile {
  readonly from: string
  readonly to: string
  readonly sizeBytes: number
  readonly mtimeMs: number
  readonly sameDisk: boolean
  /** `null` for a file that goes with the videos. */
  readonly origin: OriginRow | null
}

export interface RefusedFile {
  readonly name: string
  readonly refusal: MediaMoveFileRefusal
}

export interface MovePlan {
  readonly files: readonly PlannedFile[]
  readonly refused: readonly RefusedFile[]
  /** Names already at the new place. */
  readonly present: readonly string[]
  readonly videos: number
  readonly otherFiles: number
  readonly totalBytes: number
  readonly copyBytes: number
  readonly freeBytes: number | null
  readonly refusal: MediaFolderRefusal | null
}

const emptyPlan = (refusal: MediaFolderRefusal): MovePlan => ({
  files: [],
  refused: [],
  present: [],
  videos: 0,
  otherFiles: 0,
  totalBytes: 0,
  copyBytes: 0,
  freeBytes: null,
  refusal,
})

const within = (folder: string, path: string): boolean => path.startsWith(`${folder}${sep}`)

/** The folder a file's new place is measured from: the title's folder, never above a library folder. */
function baseOf(title: Title, path: string, roots: readonly string[]): string {
  const own = titleFolderOf(title.kind, path)
  const root = roots
    .filter((candidate) => within(candidate, path))
    .toSorted((a, b) => b.length - a.length)[0]
  return root !== undefined && !within(root, own) ? root : own
}

/**
 * Every visible file of a title folder that is not a video; `null` when the folder also holds a video
 * of something else, and then only the files named after the title's videos go with them.
 */
async function otherFilesOf(
  list: DiskIo['list'],
  folder: string,
  videos: ReadonlySet<string>,
  unread: Set<string>,
): Promise<readonly string[] | null> {
  const out: string[] = []
  let entries
  try {
    entries = await list(folder)
  } catch {
    unread.add(folder)
    return []
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      const below = await otherFilesOf(list, path, videos, unread)
      if (below === null) return null
      out.push(...below)
    } else if (VIDEO_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      if (!videos.has(path)) return null
    } else if (entry.isFile()) {
      out.push(path)
    }
  }
  return out
}

/** Names below `folder` that are links to one of the videos: they would lead nowhere after a move. */
async function linksTo(
  list: DiskIo['list'],
  folder: string,
  videos: ReadonlySet<string>,
  unread: Set<string>,
): Promise<readonly string[]> {
  const out: string[] = []
  let entries
  try {
    entries = await list(folder)
  } catch {
    unread.add(folder)
    return out
  }
  for (const entry of entries) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) out.push(...(await linksTo(list, path, videos, unread)))
    else if (entry.isSymbolicLink()) {
      try {
        if (videos.has(await realpath(path))) out.push(path)
      } catch {
        // Leads nowhere already.
      }
    }
  }
  return out
}

interface Source {
  readonly path: string
  readonly sizeBytes: number
  readonly mtimeMs: number
  readonly origin: ((to: string) => OriginRow) | null
}

interface Sources {
  readonly sources: readonly Source[]
  readonly refused: readonly RefusedFile[]
}

async function sourcesOf(
  ctx: BinContext,
  title: Title,
  roots: readonly string[],
): Promise<Sources> {
  const sources: Source[] = []
  const refused: RefusedFile[] = []
  const rowAt = new Map(
    title.rows.flatMap((row) => (row.filePath === null ? [] : [[row.filePath, row] as const])),
  )
  const onDisk = new Set(title.videos.flatMap((video) => [video.path, ...video.aliases]))
  for (const [path] of rowAt) {
    if (!onDisk.has(path)) refused.push({ name: basename(path), refusal: 'missing' })
  }
  for (const video of title.videos) {
    const name = video.file.name
    const state = await stateOf(stateDeps(ctx), video.itemIds, video.mtimeMs)
    const row = rowAt.get(video.path)
    if (state !== 'free') refused.push({ name, refusal: state })
    else if (video.aliases.length > 0) refused.push({ name, refusal: 'linked' })
    else if (video.indexed === null || row === undefined) {
      refused.push({ name, refusal: 'changed' })
    } else {
      const checked = await checkLibraryFile(video.path, roots, video.indexed)
      if (!checked.ok) refused.push({ name, refusal: checked.refusal })
      else {
        sources.push({
          path: video.path,
          ...video.indexed,
          origin: (to) => originOf(row, title.item, to),
        })
      }
    }
  }
  const videos = new Set(title.videos.map((video) => video.path))
  const others = new Set(companionsWith(title, videos).map((entry) => entry.path))
  const folders = new Set([...videos].map((path) => titleFolderOf(title.kind, path)))
  const reals = new Set(await Promise.all([...videos].map((path) => realpath(path))))
  const { list } = ctx.deps.relocation
  const unread = new Set<string>()
  for (const folder of folders) {
    if (roots.some((root) => root === folder || within(folder, root))) continue
    for (const link of await linksTo(list, folder, reals, unread)) {
      refused.push({ name: basename(link), refusal: 'linked' })
    }
    for (const path of (await otherFilesOf(list, folder, videos, unread)) ?? []) others.add(path)
  }
  for (const folder of unread) refused.push({ name: basename(folder), refusal: 'unreadable' })
  for (const path of others) {
    try {
      const found = await lstat(path)
      const version = { sizeBytes: found.size, mtimeMs: Math.floor(found.mtimeMs) }
      const checked = await checkLibraryFile(path, roots, version)
      if (checked.ok) sources.push({ path, ...version, origin: null })
      else refused.push({ name: basename(path), refusal: checked.refusal })
    } catch {
      refused.push({ name: basename(path), refusal: 'unreadable' })
    }
  }
  return { sources, refused }
}

export async function planMove(
  ctx: BinContext,
  title: Title,
  target: Target,
  roots: readonly string[],
): Promise<MovePlan> {
  const rows: readonly ItemRow[] = title.rows.filter((row) => row.filePath !== null)
  if (isManagedElsewhere(rows)) return emptyPlan('managed-elsewhere')
  const found = await sourcesOf(ctx, title, roots)
  const refused = [...found.refused]
  const present: string[] = []
  const taken = new Set<string>()
  const files: PlannedFile[] = []
  for (const source of found.sources) {
    const to = join(target.path, relative(baseOf(title, source.path, roots), source.path))
    if (to === source.path) continue
    const name = basename(to)
    if (taken.has(to) || (await presenceOf(to)) !== 'no') {
      present.push(name)
      refused.push({ name, refusal: 'target-exists' })
      continue
    }
    taken.add(to)
    files.push({
      from: source.path,
      to,
      sizeBytes: source.sizeBytes,
      mtimeMs: source.mtimeMs,
      sameDisk: await ctx.deps.relocation.sameDisk(source.path, to),
      origin: source.origin?.(to) ?? null,
    })
  }
  const copyBytes = files.reduce((sum, file) => sum + (file.sameDisk ? 0 : file.sizeBytes), 0)
  const freeBytes = await ctx.deps.relocation.freeBytes(target.path)
  const plan = {
    files,
    refused,
    present,
    videos: files.filter((file) => file.origin !== null).length,
    otherFiles: files.filter((file) => file.origin === null).length,
    totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
    copyBytes,
    freeBytes,
  }
  return { ...plan, refusal: refusalOf(ctx, plan) }
}

function refusalOf(ctx: BinContext, plan: Omit<MovePlan, 'refusal'>): MediaFolderRefusal | null {
  if (ctx.deps.isScanning()) return 'scanning'
  if (plan.refused.length > 0) return 'files-refused'
  if (plan.files.length === 0) return 'nothing-to-move'
  if (plan.copyBytes === 0) return null
  if (plan.freeBytes === null) return 'space-unreadable'
  return plan.freeBytes < plan.copyBytes + FREE_MARGIN_BYTES ? 'no-space' : null
}
