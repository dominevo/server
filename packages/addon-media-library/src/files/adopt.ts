/**
 * Use a folder that already has the files: nothing is moved, copied or deleted. The library looks
 * there for the files it finds (the same season and episode; for a film its file), under the ids the
 * title has, and leaves the ones it replaces alone on disk.
 */
import { lstat, realpath } from 'node:fs/promises'
import { basename, relative, sep } from 'node:path'
import type { MediaFileState, MediaFolderRefusal } from '@dominevo/types'
import { EMPTY_FOLDER_PINS } from '../folder-pins.js'
import { folderItemsPinned } from '../folder-items.js'
import { walkFolder } from '../folder-walker.js'
import type { NewItem } from '../new-item.js'
import type { ItemRow } from '../rows.js'
import { createLocalReader } from '../sidecars.js'
import { type Carry, NO_CARRY, planCarry } from './carry.js'
import type { BinContext } from './context.js'
import { isManagedElsewhere, originOf } from './identity.js'
import { stateDeps } from './move.js'
import type { FileVersion } from './origins.js'
import { repoint } from './repoint.js'
import { type Target, titleFolderOf } from './targets.js'
import { companionsIn } from './companions.js'
import { stateOf, type Title } from './title.js'

export interface Missing {
  readonly seasonNumber: number | null
  readonly episodeNumber: number | null
  readonly name: string
}

export interface Adopted {
  readonly changed: number
  readonly bytes: number
}

export interface AdoptPlan {
  readonly found: readonly { readonly row: ItemRow; readonly to: string }[]
  readonly missing: readonly Missing[]
  readonly total: number
  readonly refusal: MediaFolderRefusal | null
  /** What happens to the marks on the entries the folder was catalogued as. */
  readonly history: Carry
}

/** The episodes and films the title holds: one per file the catalogue knows. */
const filed = (title: Title): readonly ItemRow[] =>
  title.rows.filter((row) => row.filePath !== null)

/** The video files of `folder` that really lie in it, read as the scan reads them. */
async function videosOf(target: Target): Promise<readonly NewItem[]> {
  const walked = await walkFolder(target.path)
  const real = await realpath(target.path)
  const paths: string[] = []
  for (const { path } of walked.files) {
    try {
      if (!(await lstat(path)).isFile()) continue
      if ((await realpath(path)).startsWith(`${real}${sep}`)) paths.push(path)
    } catch {
      // Gone since the listing.
    }
  }
  const read = await folderItemsPinned(target.root, paths, createLocalReader(), EMPTY_FOLDER_PINS)
  return read.items.filter((item) => item.filePath !== null)
}

const episodeKey = (item: {
  readonly seasonNumber?: number | null
  readonly episodeNumber?: number | null
}): string => `${item.seasonNumber ?? 0}x${item.episodeNumber ?? '?'}`

/** The file of the folder that is the one of `row`, among those not taken yet. */
function counterpart(
  title: Title,
  row: ItemRow,
  videos: readonly NewItem[],
  taken: ReadonlySet<string>,
): string | null {
  const free = videos.flatMap((item) =>
    item.filePath === null || taken.has(item.filePath) ? [] : [{ item, path: item.filePath }],
  )
  const sameName = (path: string): boolean => basename(path) === basename(row.filePath ?? '')
  const matching =
    title.kind === 'series'
      ? free.filter(
          ({ item }) => row.episodeNumber !== null && episodeKey(item) === episodeKey(row),
        )
      : free.some(({ path }) => sameName(path))
        ? free.filter(({ path }) => sameName(path))
        : free.length === 1 && filed(title).length === 1
          ? free
          : []
  return (matching.find(({ path }) => sameName(path)) ?? matching[0])?.path ?? null
}

/**
 * The rows that ask for a file. The folder's files may already be catalogued under the title, as
 * second copies: of two rows of one episode, or of the film, the later one gives way when it is the
 * one in the folder, and its marks are carried to the other.
 */
function askingRows(title: Title, target: Target): readonly ItemRow[] {
  const rows = filed(title)
  const inside = (row: ItemRow): boolean => (row.filePath ?? '').startsWith(`${target.path}${sep}`)
  const twinOf = (row: ItemRow): ItemRow | undefined =>
    rows.find(
      (other) =>
        !inside(other) &&
        (title.kind === 'series'
          ? other.episodeNumber !== null && episodeKey(other) === episodeKey(row)
          : other.id === title.item.id),
    )
  return rows.filter((row) => {
    if (!inside(row) || row.id === title.item.id) return true
    const twin = twinOf(row)
    return twin === undefined || (title.kind === 'series' && row.addedAt < twin.addedAt)
  })
}

export async function planAdopt(ctx: BinContext, title: Title, target: Target): Promise<AdoptPlan> {
  const rows = askingRows(title, target)
  const empty = { found: [], missing: [], total: rows.length, history: NO_CARRY }
  if (isManagedElsewhere(rows)) return { ...empty, refusal: 'managed-elsewhere' }
  if (!target.exists) return { ...empty, refusal: 'not-a-folder' }
  const videos = await videosOf(target)
  const taken = new Set<string>()
  const found: { row: ItemRow; to: string }[] = []
  const missing: Missing[] = []
  for (const row of rows) {
    // A file already there is found, and changes nothing.
    const inside = (row.filePath ?? '').startsWith(`${target.path}${sep}`)
    const to = inside ? row.filePath : counterpart(title, row, videos, taken)
    if (to === null) {
      missing.push({
        seasonNumber: row.seasonNumber,
        episodeNumber: row.episodeNumber,
        name: basename(row.filePath ?? ''),
      })
      continue
    }
    taken.add(to)
    found.push({ row, to })
  }
  const refusal = ctx.deps.isScanning() ? 'scanning' : busyRefusal(await statesOf(ctx, rows))
  return {
    history: await planCarry(
      ctx,
      title,
      found.filter(({ row, to }) => row.filePath !== to),
    ),
    found,
    missing,
    total: rows.length,
    refusal: refusal ?? (found.length === 0 ? 'nothing-found' : null),
  }
}

const statesOf = (ctx: BinContext, rows: readonly ItemRow[]): Promise<MediaFileState> =>
  stateOf(
    stateDeps(ctx),
    rows.map((row) => row.id),
    0,
  )

const busyRefusal = (state: MediaFileState): MediaFolderRefusal | null =>
  state === 'free' ? null : state

export async function applyAdopt(
  ctx: BinContext,
  title: Title,
  target: Target,
  plan: AdoptPlan,
): Promise<Adopted> {
  const changed = plan.found.filter(({ row, to }) => row.filePath !== to)
  if (changed.length === 0) return { changed: 0, bytes: 0 }
  const paths = new Map(changed.map(({ row, to }) => [row.filePath ?? '', to]))
  const folders = new Map(
    [...paths.keys()].map((from) => [titleFolderOf(title.kind, from), target.path] as const),
  )
  // Pictures of the old folder that the new one also has, under the same name.
  const pictures = new Map<string, string>()
  for (const [from, to] of folders) {
    for (const companion of (await companionsIn(from)) ?? []) {
      const there = `${to}/${relative(from, companion.path)}`
      try {
        if ((await lstat(there)).isFile()) pictures.set(companion.path, there)
      } catch {
        // Not in the new folder: the next scan says what is.
      }
    }
  }
  let bytes = 0
  for (const { to } of changed) bytes += (await lstat(to)).size
  // The old files as they are now: one the probe never read is left out all the same.
  const versions = new Map<string, FileVersion>()
  for (const from of paths.keys()) {
    const found = await ctx.deps.relocation.versionOf(from)
    if (found !== null) versions.set(from, found)
  }
  await repoint(
    ctx.deps.db,
    {
      rows: [...changed.map(({ row }) => row), ...(title.kind === 'series' ? [title.item] : [])],
      paths,
      files: pictures,
      folders,
      origins: changed.map(({ row, to }) => originOf(row, title.item, to)),
      leaving: false,
      versions,
      extra: plan.history.writes,
    },
    ctx.invalid,
  )
  return { changed: changed.length, bytes }
}
