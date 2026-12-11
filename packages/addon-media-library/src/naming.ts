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

/** Release tags a file name puts in brackets after the title: a language or a source note, never part of the name. */
const RELEASE_TAGS = ['ITA', 'ENG', 'SUB ITA', 'SUB ENG', 'SUB', 'MULTI', 'DUAL', 'DUB']
const TRAILING_TAG = new RegExp(
  `\\s*[([](?:${RELEASE_TAGS.map((tag) => tag.replace(' ', '[\\s._-]?')).join('|')})[)\\]]\\s*$`,
  'i',
)

/** A title without the release tags a file name puts in brackets after it. */
export function stripReleaseTags(title: string): string {
  let out = title
  for (
    let next = out.replace(TRAILING_TAG, '');
    next !== out;
    next = out.replace(TRAILING_TAG, '')
  ) {
    out = next
  }
  return out.trim()
}

const LEADING_TAG = new RegExp(
  `^[([](?:${RELEASE_TAGS.map((tag) => tag.replace(' ', '[\\s._-]?')).join('|')})[)\\]]\\s*`,
  'i',
)
const EPISODE_TOKEN = /\s*[-\u2013\u2014]?\s*\b\d{1,2}\s*[x\u00d7]\s*\d{2,3}\b.*$/i

export interface FolderSeriesName {
  readonly title: string
  readonly year: number | null
  /** The folder name carried a tag, an episode token or a year the title was cleaned of. */
  readonly cleaned: boolean
}

/** The series a folder names: language tags, a trailing `3x01` episode token and a year suffix are not the title. */
export function seriesNameOfFolder(folderName: string): FolderSeriesName {
  let name = folderName.trim()
  for (
    let next = name.replace(LEADING_TAG, '');
    next !== name;
    next = name.replace(LEADING_TAG, '')
  ) {
    name = next
  }
  name = name.replace(EPISODE_TOKEN, '')
  const guess = guessFromFilename(stripReleaseTags(name), '')
  const title = stripReleaseTags(guess.title)
  return {
    title,
    year: guess.year,
    cleaned: guess.year !== null || title !== cleanName(folderName),
  }
}

const WORD_PLUS = /(?<=[^\s+])\+(?=[^\s+])/g

/**
 * A name with no whitespace at all that joins its words with `+` (`Harry+Potter+e+la+pietra`): the `+`
 * is a space. A name that already has spaces keeps its `+` (`C++ Primer`, `Love +Death`).
 */
function plusAsSpace(raw: string): string {
  return /\s/.test(raw) ? raw : raw.replace(WORD_PLUS, ' ')
}

function cleanName(raw: string, plusSeparates = true): string {
  return (plusSeparates ? plusAsSpace(raw) : raw)
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s-]+$/, '')
    .trim()
}

/** Guess what a file nobody catalogued is, from its name: `Show.S01E02…` is an episode, anything else a movie. */
export function guessFromFilename(
  fileName: string,
  parentDir: string,
  plusSeparates = true,
): FolderGuess {
  const stem = fileName.replace(/\.[A-Za-z0-9]+$/, '')
  const base = plusSeparates ? plusAsSpace(stem) : stem
  const episode = /^(.*?)[\s._-]*S(\d{1,2})E(\d{1,4})/i.exec(base)
  if (episode?.[2] !== undefined && episode[3] !== undefined) {
    const named = stripReleaseTags(cleanName(episode[1] ?? '', plusSeparates))
    return {
      kind: 'episode',
      title: named === '' ? cleanName(parentDir, plusSeparates) : named,
      year: null,
      seasonNumber: Number(episode[2]),
      episodeNumber: Number(episode[3]),
    }
  }
  const year = /[([.\s_+-]((?:19|20)\d{2})[)\].\s_+-]/.exec(`${base} `)
  const title = cleanName(year ? base.slice(0, year.index) : base, plusSeparates)
  return {
    kind: 'movie',
    title: title === '' ? cleanName(base, plusSeparates) : title,
    year: year?.[1] !== undefined ? Number(year[1]) : null,
    seasonNumber: null,
    episodeNumber: null,
  }
}

/** The most episodes one file may claim: a larger span is a release tag read as a number, not a range. */
export const MAX_EPISODE_SPAN = 10

/**
 * The episodes a file name claims after its season marker: `S01E01E02`, `S01E01-E02` and `S01E01-02` are
 * episodes 1 and 2. A name with one episode answers that one; a descending or wider-than-
 * {@link MAX_EPISODE_SPAN} range is not a range, so only the first is answered. `[]` when there is no marker.
 */
export function episodeRangeOf(fileName: string): readonly number[] {
  const match = /S\d{1,2}E(\d{1,4})(?:-?E(\d{1,4})|-(\d{1,4}))(?!\d)/i.exec(fileName)
  const single = /S\d{1,2}E(\d{1,4})/i.exec(fileName)
  const first = Number(match?.[1] ?? single?.[1])
  if (single === null || Number.isNaN(first)) return []
  const last = Number(match?.[2] ?? match?.[3] ?? first)
  if (last <= first || last - first + 1 > MAX_EPISODE_SPAN) return [first]
  return Array.from({ length: last - first + 1 }, (_unused, index) => first + index)
}
