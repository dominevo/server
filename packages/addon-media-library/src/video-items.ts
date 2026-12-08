import { basename, dirname, extname, join, relative, sep } from 'node:path'
import { hashKey, itemId } from './naming.js'
import { type NewItem, newItem } from './new-item.js'
import { type DirListing, type LocalReader, localCover } from './sidecars.js'

const FOLDER = 'folder'
const IMAGE_EXTENSIONS: readonly string[] = ['.jpg', '.jpeg', '.png']
const ALBUM_POSTER_STEMS: readonly string[] = ['folder', 'poster']
const FILE_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[\s._-]+|$)/
const TRAILING_ID = /\s*\[[^\]]{1,64}\]\s*$/

/** The file's mtime in ms, or `null` when it cannot be read. */
export type MtimeOf = (path: string) => Promise<number | null>

/** A calendar day as UTC midnight; `null` when it is not a real date. */
function dayMs(year: number, month: number, day: number): number | null {
  const ms = Date.UTC(year, month - 1, day)
  const back = new Date(ms)
  return back.getUTCFullYear() === year &&
    back.getUTCMonth() === month - 1 &&
    back.getUTCDate() === day
    ? ms
    : null
}

function leadingDate(text: string | null, pattern: RegExp): number | null {
  const match = text === null ? null : pattern.exec(text)
  return match?.[1] === undefined || match[2] === undefined || match[3] === undefined
    ? null
    : dayMs(Number(match[1]), Number(match[2]), Number(match[3]))
}

/** The date an nfo `premiered` / `aired` text starts with (`2024-05-01`), or `null`. */
export function dateOfText(text: string | null): number | null {
  return leadingDate(text, /^(\d{4})-(\d{2})-(\d{2})/)
}

function dateOfFileName(stem: string): number | null {
  return leadingDate(stem, FILE_DATE)
}

/** The file name without a leading `YYYY-MM-DD - ` and a trailing ` [id]`. */
export function titleOfVideoFile(stem: string): string {
  const dated = dateOfFileName(stem) === null ? stem : stem.replace(FILE_DATE, '')
  const cleaned = dated.replace(TRAILING_ID, '').trim()
  return cleaned === '' ? stem : cleaned
}

function imageIn(listing: DirListing, dir: string, stem: string): string | null {
  for (const ext of IMAGE_EXTENSIONS) {
    const real = listing.get(`${stem.toLowerCase()}${ext}`)
    if (real !== undefined) return join(dir, real)
  }
  return null
}

interface VideoFacts {
  readonly title: string
  readonly overview: string | null
  readonly publishedAt: number | null
  readonly year: number | null
  readonly poster: string | null
}

async function factsOf(path: string, reader: LocalReader, mtimeOf: MtimeOf): Promise<VideoFacts> {
  const dir = dirname(path)
  const stem = basename(path, extname(path))
  const listing = await reader.list(dir)
  const nfoName = listing.get(`${stem.toLowerCase()}.nfo`)
  const nfo = nfoName === undefined ? null : await reader.nfo(join(dir, nfoName))
  const publishedAt =
    dateOfText(nfo?.premiered ?? null) ?? dateOfFileName(stem) ?? (await mtimeOf(path))
  const poster = imageIn(listing, dir, stem)
  return {
    title: nfo?.title ?? titleOfVideoFile(stem),
    overview: nfo?.plot ?? null,
    publishedAt,
    year: publishedAt === null ? null : new Date(publishedAt).getUTCFullYear(),
    poster: poster === null ? null : localCover(poster),
  }
}

/** The first folder below `root` that holds `path`, or `null` for a file directly in the root. */
function albumDirOf(root: string, path: string): string | null {
  const [first, ...rest] = relative(root, path).split(sep)
  return first === undefined || rest.length === 0 ? null : join(root, first)
}

async function albumPoster(albumDir: string, reader: LocalReader): Promise<string | null> {
  const listing = await reader.list(albumDir)
  for (const stem of ALBUM_POSTER_STEMS) {
    const found = imageIn(listing, albumDir, stem)
    if (found !== null) return localCover(found)
  }
  return null
}

/** One videos root with the files the walk found under it. */
export interface VideoRootFiles {
  readonly root: string
  readonly paths: readonly string[]
}

/** An album row the library already holds, as far as the merge needs it. */
export interface KnownAlbum {
  readonly id: string
  readonly title: string
  readonly addedAt: number
}

export interface VideoItemsResult {
  readonly items: NewItem[]
  /** Albums that gather folders of the same name from more than one place. */
  readonly merged: number
}

/** The album identity of a folder name: NFC, trimmed, whitespace collapsed, case-insensitive. */
export function albumKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
}

interface AlbumGroup {
  /** Folders of this album, in the order of the roots (then by name). */
  readonly dirs: string[]
  readonly members: string[]
}

/** The album id that lives on: the oldest known row of the group, ties by id; else the first folder's. */
function survivingAlbumId(
  key: string,
  dirs: readonly string[],
  known: readonly KnownAlbum[],
): string {
  const own = dirs.map((dir) => itemId(FOLDER, 'a', hashKey(dir)))
  const held = known
    .filter((album) => own.includes(album.id) || albumKey(album.title) === key)
    .toSorted((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id))
  return held[0]?.id ?? own[0] ?? itemId(FOLDER, 'a', hashKey(key))
}

/**
 * The items of the VIDEOS roots. The first-level folder is an album (its name is the title), whatever
 * is deeper belongs to that album, and a file directly in a root is a loose top-level video. Folders
 * of the same normalised name, in any root, are ONE album: its title is the spelling of the first root
 * listed, its id the oldest row the library already holds for it (so watch state and "recently added"
 * survive a merge; the other rows are no longer seen and the scan's prune retires them). No item here
 * is ever asked of an online provider. Ids: album `folder:a:<hash of its first folder>` for a new one,
 * video `folder:v:<hash of its path>`.
 */
export async function videoItems(
  roots: readonly VideoRootFiles[],
  reader: LocalReader,
  mtimeOf: MtimeOf,
  known: readonly KnownAlbum[] = [],
): Promise<VideoItemsResult> {
  const albums = new Map<string, AlbumGroup>()
  const loose: string[] = []
  // Roots may overlap (one inside another): a file belongs to the first root listed that holds it.
  const claimed = new Set<string>()
  for (const { root, paths } of roots) {
    for (const path of paths.toSorted()) {
      if (claimed.has(path)) continue
      claimed.add(path)
      const albumDir = albumDirOf(root, path)
      if (albumDir === null) {
        loose.push(path)
        continue
      }
      const key = albumKey(basename(albumDir))
      const group = albums.get(key) ?? { dirs: [], members: [] }
      if (!group.dirs.includes(albumDir)) group.dirs.push(albumDir)
      group.members.push(path)
      albums.set(key, group)
    }
  }
  const videoRow = async (path: string, parentId: string | null): Promise<NewItem> => {
    const facts = await factsOf(path, reader, mtimeOf)
    return newItem({
      id: itemId(FOLDER, 'v', hashKey(path)),
      kind: 'video',
      title: facts.title,
      sourceId: FOLDER,
      topLevel: parentId === null,
      parentId,
      year: facts.year,
      overview: facts.overview,
      posterSource: facts.poster,
      publishedAt: facts.publishedAt,
      filePath: path,
    })
  }
  const out: NewItem[] = []
  for (const path of loose.toSorted()) out.push(await videoRow(path, null))
  let merged = 0
  for (const [key, group] of albums) {
    if (group.dirs.length > 1) merged += 1
    const albumId = survivingAlbumId(key, group.dirs, known)
    const videos = await Promise.all(
      group.members.toSorted().map((path) => videoRow(path, albumId)),
    )
    const newest = videos.toSorted((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))[0]
    let own: string | null = null
    for (const dir of group.dirs) {
      own = await albumPoster(dir, reader)
      if (own !== null) break
    }
    const first = group.dirs[0]
    out.push(
      newItem({
        id: albumId,
        kind: 'album',
        title: first === undefined ? key : basename(first),
        sourceId: FOLDER,
        topLevel: true,
        posterSource: own ?? newest?.posterSource ?? null,
      }),
      ...videos,
    )
  }
  return { items: out, merged }
}
