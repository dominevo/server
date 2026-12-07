import { createHash } from 'node:crypto'

/** Case- and accent-insensitive form of a title, for search and ordering. */
export function foldTitle(title: string): string {
  return title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

/** The ordering key: the folded title without a leading article. */
export function sortKey(title: string): string {
  return foldTitle(title).replace(/^(the|a|an|il|lo|la|le|i|gli|un|una)\s+/, '')
}

/** A stable short id for a thing that has no id of its own (a folder-found file or show). */
export function hashKey(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 16)
}

export type ItemIdLetter = 's' | 'm' | 'e' | 'a' | 'v'

export function itemId(sourceId: string, letter: ItemIdLetter, key: string | number): string {
  return `${sourceId}:${letter}:${key}`
}

const ID_PATTERN = /^[a-z-]+:[smeav]:[A-Za-z0-9]+$/

/** An item id as a client may send it: the shape this module mints, nothing else. */
export function isItemId(candidate: string): boolean {
  return ID_PATTERN.test(candidate)
}

/** Apply a path-prefix mapping (arr path → local path). A path outside the prefix is returned unchanged. */
export function mapPath(path: string, from: string, to: string): string {
  if (from === '' || to === '') return path
  const prefix = from.replace(/\/+$/, '')
  if (path === prefix) return to.replace(/\/+$/, '')
  if (path.startsWith(`${prefix}/`)) return `${to.replace(/\/+$/, '')}${path.slice(prefix.length)}`
  return path
}

export interface FolderGuess {
  readonly kind: 'movie' | 'episode'
  readonly title: string
  readonly year: number | null
  readonly seasonNumber: number | null
  readonly episodeNumber: number | null
}

function cleanName(raw: string): string {
  return raw
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s-]+$/, '')
    .trim()
}

/** Guess what a file nobody catalogued is, from its name: `Show.S01E02…` is an episode, anything else a movie. */
export function guessFromFilename(fileName: string, parentDir: string): FolderGuess {
  const base = fileName.replace(/\.[A-Za-z0-9]+$/, '')
  const episode = /^(.*?)[\s._-]*S(\d{1,2})E(\d{1,3})/i.exec(base)
  if (episode?.[2] !== undefined && episode[3] !== undefined) {
    const named = cleanName(episode[1] ?? '')
    return {
      kind: 'episode',
      title: named === '' ? cleanName(parentDir) : named,
      year: null,
      seasonNumber: Number(episode[2]),
      episodeNumber: Number(episode[3]),
    }
  }
  const year = /[([.\s_-]((?:19|20)\d{2})[)\].\s_-]/.exec(`${base} `)
  const title = cleanName(year ? base.slice(0, year.index) : base)
  return {
    kind: 'movie',
    title: title === '' ? cleanName(base) : title,
    year: year?.[1] !== undefined ? Number(year[1]) : null,
    seasonNumber: null,
    episodeNumber: null,
  }
}
