import { compareIds, type LanguageText } from './language-text.js'
import type { IndexedChild, IndexedPerson, IndexedTitle, LibraryIndex } from './library-index.js'
import { foldTitle } from './naming.js'

/**
 * Search over what the caller may see: titles, the people credited in them, and episodes. The text
 * typed is folded (case, accents) and looked for as plain text: it is never handed to a query
 * language, so nothing in it has a meaning to escape. Signs
 * between words do not have to be typed.
 */

export const SEARCH_GROUP_DEFAULT_LIMIT = 12

/** What a search reads; `titles` is already cut to what the caller may see. */
export interface SearchView {
  readonly index: LibraryIndex
  readonly titles: readonly IndexedTitle[]
  /** Whether the caller may see the title of this id. */
  readonly sees: (titleId: string) => boolean
  /** Whether they may see this episode: its own rating may be above its series'. */
  readonly seesEpisode: (episode: IndexedChild) => boolean
  readonly text: LanguageText
}

export interface PersonMatch {
  readonly person: IndexedPerson
  /** How many titles the caller may see credit them. */
  readonly titleCount: number
  /** A visible title whose credit carries their picture, or `null`. */
  readonly photoTitleId: string | null
}

export interface SearchGroup<T> {
  readonly items: readonly T[]
  readonly total: number
}

export interface SearchOutcome {
  readonly titles: SearchGroup<IndexedTitle>
  readonly people: SearchGroup<PersonMatch>
  readonly episodes: SearchGroup<IndexedChild>
}

/** Where the text was found: at the very start, at the start of a word, or inside one. */
export type MatchPlace = 0 | 1 | 2

const WORD_CHARACTER = /[\p{L}\p{N}]/u

/** The best place `needle` is found in `fold`, or `null` when it is not there. */
export function matchPlace(fold: string, needle: string): MatchPlace | null {
  let at = fold.indexOf(needle)
  if (at < 0) return null
  if (at === 0) return 0
  while (at >= 0) {
    if (!WORD_CHARACTER.test(fold.charAt(at - 1))) return 1
    at = fold.indexOf(needle, at + 1)
  }
  return 2
}

/** Below this many characters a text typed without spaces is not looked for across words. */
const JOINED_MIN_LENGTH = 4

const NOT_WORDS = /[^\p{L}\p{N}]+/gu

/** The text typed, folded, with the two looser forms a title may be spelled in. */
export interface SearchNeedle {
  readonly plain: string
  /** Its words with one space between them; `''` when it has none. */
  readonly words: string
  /** Its words joined; `''` when too short to mean one title. */
  readonly joined: string
}

export function searchNeedle(query: string): SearchNeedle {
  const plain = foldTitle(query)
  const words = plain.replace(NOT_WORDS, ' ').trim()
  const joined = words.replaceAll(' ', '')
  return { plain, words, joined: joined.length < JOINED_MIN_LENGTH ? '' : joined }
}

/**
 * The best place the text typed is found in a title: as typed, else with every sign between words
 * read as a space ("spider man" finds "Spider-Man"), else with the words joined ("spiderman", from the
 * start of the title only), which counts as a match inside a word.
 */
export function placeInTitle(fold: string, needle: SearchNeedle): MatchPlace | null {
  const asTyped = matchPlace(fold, needle.plain)
  if (asTyped !== null || needle.words === '') return asTyped
  const words = fold.replace(NOT_WORDS, ' ').trim()
  const byWords = matchPlace(words, needle.words)
  if (byWords !== null || needle.joined === '') return byWords
  return words.replaceAll(' ', '').startsWith(needle.joined) ? 2 : null
}

function better(a: MatchPlace | null, b: MatchPlace | null): MatchPlace | null {
  if (a === null) return b
  if (b === null) return a
  return a < b ? a : b
}

interface Ranked<T> {
  readonly item: T
  readonly place: MatchPlace
}

/** The first `limit` of `found` in `order`, without sorting all of them: a short text matches a lot. */
function firstOf<T>(
  found: readonly Ranked<T>[],
  limit: number,
  order: (a: T, b: T) => number,
): SearchGroup<T> {
  const compare = (a: Ranked<T>, b: Ranked<T>): number => a.place - b.place || order(a.item, b.item)
  const top: Ranked<T>[] = []
  for (const entry of found) {
    const worst = top.at(-1)
    if (top.length >= limit && worst !== undefined && compare(entry, worst) >= 0) continue
    let low = 0
    let high = top.length
    while (low < high) {
      const middle = (low + high) >>> 1
      const held = top[middle]
      if (held !== undefined && compare(entry, held) < 0) high = middle
      else low = middle + 1
    }
    top.splice(low, 0, entry)
    if (top.length > limit) top.pop()
  }
  return { items: top.map((entry) => entry.item), total: found.length }
}

const EMPTY: SearchOutcome = {
  titles: { items: [], total: 0 },
  people: { items: [], total: 0 },
  episodes: { items: [], total: 0 },
}

export function searchLibraryIndex(
  view: SearchView,
  query: string,
  limit: number = SEARCH_GROUP_DEFAULT_LIMIT,
): SearchOutcome {
  const needle = searchNeedle(query)
  if (needle.plain === '') return EMPTY
  const { index, text } = view

  const titles: Ranked<IndexedTitle>[] = []
  for (const title of view.titles) {
    const shown = text.fold(title)
    const place = better(
      placeInTitle(title.fold, needle),
      shown === title.fold ? null : placeInTitle(shown, needle),
    )
    if (place !== null) titles.push({ item: title, place })
  }

  const people: Ranked<PersonMatch>[] = []
  for (const person of index.people.values()) {
    const place = placeInTitle(person.fold, needle)
    if (place === null) continue
    let titleCount = 0
    for (const id of person.titleIds) if (view.sees(id)) titleCount += 1
    // Someone credited only in what the caller may not see is not there for them.
    if (titleCount === 0) continue
    people.push({
      item: {
        person,
        titleCount,
        photoTitleId: person.photoTitleIds.find((id) => view.sees(id)) ?? null,
      },
      place,
    })
  }

  const episodes: Ranked<IndexedChild>[] = []
  const folds = text.childFolds()
  index.children.forEach((child, at) => {
    if (child.kind !== 'episode') return
    const shown = folds[at] ?? child.fold
    const place = better(
      placeInTitle(child.fold, needle),
      shown === child.fold ? null : placeInTitle(shown, needle),
    )
    if (place !== null && view.seesEpisode(child)) episodes.push({ item: child, place })
  })

  const rankOfParent = (child: IndexedChild): number => {
    const parent = index.titleById.get(child.parentId)
    return parent === undefined ? Number.MAX_SAFE_INTEGER : text.rank(parent)
  }
  return {
    titles: firstOf(titles, limit, (a, b) => text.rank(a) - text.rank(b)),
    people: firstOf(
      people,
      limit,
      (a, b) =>
        b.titleCount - a.titleCount ||
        text.compareKeys(a.person.fold, b.person.fold) ||
        a.person.id - b.person.id,
    ),
    episodes: firstOf(
      episodes,
      limit,
      (a, b) =>
        rankOfParent(a) - rankOfParent(b) ||
        (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0) ||
        (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0) ||
        compareIds(a.id, b.id),
    ),
  }
}
