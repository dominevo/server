import { basename, dirname, relative, sep } from 'node:path'
import {
  foldTitle,
  guessFromFilename,
  hashKey,
  itemId,
  seriesNameOfFolder,
  stripReleaseTags,
} from './naming.js'
import { EMPTY_FOLDER_PINS, type FolderPinIndex, pinEntryForPath } from './folder-pins.js'
import { NO_ORIGINS, type Origins, type OriginRow } from './files/origins.js'
import { type NewItem, newItem } from './new-item.js'
import type { PinnedIds } from './pins.js'
import { type LocalReader, seasonOfFolder } from './sidecars.js'

export const FOLDER = 'folder'

/** `1x02`, `E02`, `Episode 2`, a bare `02 - Title`: only read inside a season folder. */
function loneEpisodeNumber(baseName: string): number | null {
  const match =
    /^(?:s\d{1,2})?[\s._-]*(?:e|ep|episode)[\s._-]*(\d{1,3})\b/i.exec(baseName) ??
    /^(\d{1,3})(?:[\s._-]|$)/.exec(baseName)
  return match?.[1] === undefined ? null : Number(match[1])
}

function crossFormat(baseName: string): { season: number; episode: number } | null {
  const match = /(?:^|[\s._-])(\d{1,2})[x\u00d7](\d{2,3})(?:[\s._-]|$)/i.exec(baseName)
  return match?.[1] === undefined || match[2] === undefined
    ? null
    : { season: Number(match[1]), episode: Number(match[2]) }
}

interface Classified {
  readonly path: string
  readonly kind: 'movie' | 'episode'
  /** The folder that holds the show, or `null` when only the file name says which show it is. */
  readonly seriesDir: string | null
  readonly namedTitle: string
  /** The title as the catalogue parsed it before `+` separated words: only the series id derives from it. */
  readonly legacyTitle: string
  readonly season: number | null
  readonly episode: number | null
  readonly year: number | null
}

function within(root: string, dir: string): boolean {
  const rel = relative(root, dir)
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep))
}

async function tvshowDir(root: string, start: string, reader: LocalReader): Promise<string | null> {
  for (let dir = start; within(root, dir); dir = dirname(dir)) {
    if ((await reader.list(dir)).has('tvshow.nfo')) return dir
    if (dir === root || dirname(dir) === dir) break
  }
  return null
}

async function classify(root: string, path: string, reader: LocalReader): Promise<Classified> {
  const parent = dirname(path)
  const file = basename(path)
  const stem = file.replace(/\.[A-Za-z0-9]+$/, '')
  const guess = guessFromFilename(file, '')
  const folderSeason = seasonOfFolder(basename(parent))
  const cross = crossFormat(stem)
  const nfoDir = await tvshowDir(root, parent, reader)

  const season = guess.seasonNumber ?? cross?.season ?? folderSeason
  let episode = guess.episodeNumber ?? cross?.episode ?? null
  const looksEpisodic = guess.kind === 'episode' || cross !== null
  const inShow = folderSeason !== null || nfoDir !== null
  if (!looksEpisodic && !inShow) {
    return {
      path,
      kind: 'movie',
      seriesDir: null,
      namedTitle: guess.title,
      legacyTitle: guess.title,
      season: null,
      episode: null,
      year: guess.year,
    }
  }
  if (episode === null) episode = loneEpisodeNumber(stem)
  let seriesDir: string | null = nfoDir
  if (seriesDir === null) {
    if (folderSeason !== null) seriesDir = dirname(parent)
    else if (parent !== root) seriesDir = parent
  }
  const prefix = guess.kind === 'episode' ? guess.title : ''
  const legacyGuess = guessFromFilename(file, '', false)
  const legacyPrefix = legacyGuess.kind === 'episode' ? legacyGuess.title : ''
  return {
    path,
    kind: 'episode',
    seriesDir,
    namedTitle: prefix,
    legacyTitle: legacyPrefix,
    season,
    episode,
    year: null,
  }
}

/** The most frequent non-empty title, ties by name: the same set of files names a show the same way every scan. */
function commonTitle(titles: readonly string[]): string | null {
  const counts = new Map<string, number>()
  for (const title of titles) if (title !== '') counts.set(title, (counts.get(title) ?? 0) + 1)
  const ranked = [...counts].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return ranked[0]?.[0] ?? null
}

/** A year-bearing folder (`Gamma (2019)`) names a movie better than a bare file name does. */
function movieNamed(
  root: string,
  entry: Classified,
): { readonly title: string; readonly year: number | null } {
  const folder = dirname(entry.path)
  if (folder !== root && within(root, folder)) {
    const named = guessFromFilename(basename(folder), '')
    const folderHasYear = named.year !== null && named.title !== ''
    if (folderHasYear && (entry.year === null || entry.namedTitle === '')) {
      return { title: named.title, year: named.year }
    }
  }
  return { title: entry.namedTitle, year: entry.year }
}

/** What a file that was moved is: the numbers and kind it had, whatever its new folder suggests. */
function asMoved(found: Classified, moved: OriginRow): Classified {
  if (moved.kind === 'movie') return { ...found, kind: 'movie', seriesDir: null }
  const parent = dirname(found.path)
  const dir =
    found.seriesDir ?? (seasonOfFolder(basename(parent)) === null ? parent : dirname(parent))
  return {
    ...found,
    kind: 'episode',
    seriesDir: dir,
    season: moved.season,
    episode: moved.episode,
  }
}

/**
 * Group the video files of one folder root into series (by their show folder), seasons and
 * movies (one per file). Ids keep the scheme of the first folder source: a movie is
 * `folder:m:<hash of path>`, a show `folder:s:<hash of its folded title>`, an episode
 * `folder:e:<hash of path>`.
 */
export async function folderItems(
  root: string,
  paths: readonly string[],
  reader: LocalReader,
): Promise<NewItem[]> {
  return (await folderItemsPinned(root, paths, reader, EMPTY_FOLDER_PINS)).items
}

export interface PinnedFolderItems {
  readonly items: NewItem[]
  /** The ids of the folder pins that applied, by item id: the metadata step asks for these, never the name. */
  readonly pins: Map<string, PinnedIds>
  /** The item ids whose applied pin was written by an admin's identify. */
  readonly manual: Set<string>
}

/** {@link folderItems} that also answers which items a folder pin settled (a series folder, or a movie file or folder). */
export async function folderItemsPinned(
  root: string,
  paths: readonly string[],
  reader: LocalReader,
  folderPins: FolderPinIndex,
  onAmbiguous?: (name: string, candidates: number) => void,
  origins: Origins = NO_ORIGINS,
): Promise<PinnedFolderItems> {
  // A moved file's id stays the file's: a newcomer at its old path gets another one.
  const idOf = (letter: 'm' | 'e', path: string): string => {
    const own = itemId(FOLDER, letter, hashKey(path))
    return origins.taken.has(own) ? itemId(FOLDER, letter, hashKey(`${path}\n2`)) : own
  }
  const pins = new Map<string, PinnedIds>()
  const manual = new Set<string>()
  const classified = await Promise.all(paths.map((path) => classify(root, path, reader)))
  const out: NewItem[] = []
  const groups = new Map<string, Classified[]>()
  for (const found of classified) {
    const moved = origins.at(found.path)
    const entry = moved === undefined ? found : asMoved(found, moved)
    if (entry.kind === 'movie') {
      const named = moved === undefined ? movieNamed(root, entry) : moved
      const title = named.title === '' ? basename(entry.path).replace(/\.[^.]+$/, '') : named.title
      const movieId = moved?.itemId ?? idOf('m', entry.path)
      // A movie pin is keyed on the FILE: a folder may hold a whole collection, so it never settles a folder.
      const moviePin = pinEntryForPath(folderPins, entry.path, 'movie', onAmbiguous)
      if (moviePin !== null) {
        pins.set(movieId, moviePin.ids)
        if (moviePin.manual === true) manual.add(movieId)
      }
      out.push(
        newItem({
          id: movieId,
          kind: 'movie',
          title,
          sourceId: FOLDER,
          topLevel: true,
          year: named.year,
          filePath: entry.path,
        }),
      )
      continue
    }
    const key = entry.seriesDir ?? `name:${foldTitle(entry.namedTitle)}`
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [entry])
    else group.push(entry)
  }
  for (const [key, members] of groups) {
    const seriesDir = key.startsWith('name:') ? null : key
    const folderName = seriesDir === null || seriesDir === root ? null : basename(seriesDir)
    const folderGuess = folderName === null ? null : seriesNameOfFolder(folderName)
    const folderTitle = folderGuess !== null && folderGuess.title !== '' ? folderGuess.title : null
    const kept =
      members.map((entry) => origins.at(entry.path)).find((row) => row?.seriesId != null) ??
      (seriesDir === null || seriesDir === root ? undefined : origins.seriesOf(seriesDir))
    const guessed =
      (folderGuess?.cleaned === true ? folderTitle : null) ??
      commonTitle(members.map((entry) => entry.namedTitle)) ??
      folderTitle ??
      (basename(root) === '' ? 'Unknown' : basename(root))
    const title = kept?.title ?? guessed
    // The id keeps the title the catalogue always derived it from (a rescan must not re-key the series);
    // the cleaned title is for display and the provider search only.
    const legacyFolder = folderName === null ? null : guessFromFilename(folderName, '', false)
    const legacyFolderTitle =
      legacyFolder !== null && legacyFolder.title !== ''
        ? stripReleaseTags(legacyFolder.title)
        : null
    const idTitle =
      (legacyFolder !== null && legacyFolder.year !== null ? legacyFolderTitle : null) ??
      commonTitle(members.map((entry) => entry.legacyTitle)) ??
      legacyFolderTitle ??
      (basename(root) === '' ? 'Unknown' : basename(root))
    const seriesId = kept?.seriesId ?? itemId(FOLDER, 's', hashKey(foldTitle(idTitle)))
    const seriesPin =
      seriesDir === null || seriesDir === root
        ? null
        : pinEntryForPath(folderPins, seriesDir, 'series', onAmbiguous)
    if (seriesPin !== null) {
      pins.set(seriesId, seriesPin.ids)
      if (seriesPin.manual === true) manual.add(seriesId)
    }
    out.push(
      newItem({
        id: seriesId,
        kind: 'series',
        title,
        sourceId: FOLDER,
        topLevel: true,
        year: kept === undefined ? (folderGuess?.year ?? null) : kept.year,
      }),
    )
    for (const entry of members.toSorted((a, b) => a.path.localeCompare(b.path))) {
      out.push(
        newItem({
          id: origins.at(entry.path)?.itemId ?? idOf('e', entry.path),
          kind: 'episode',
          title: `${title} S${entry.season ?? 0}E${entry.episode ?? 0}`,
          titlePlaceholder: true,
          sourceId: FOLDER,
          topLevel: false,
          parentId: seriesId,
          seasonNumber: entry.season,
          episodeNumber: entry.episode,
          filePath: entry.path,
        }),
      )
    }
  }
  return { items: out, pins, manual }
}
