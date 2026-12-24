import { languageKey } from './item-text.js'
import type { IndexedChild, IndexedTitle, LibraryIndex } from './library-index.js'
import { foldTitle, sortKey } from './naming.js'

/**
 * The titles of the index as ONE language reads them: the title shown, its ordering key, its
 * folded form, and every title's place in the A–Z order of that language. Computed once per
 * language and index, so a page request sorts numbers and never runs the collator over the library.
 */
export interface LanguageText {
  readonly requested: string | undefined
  readonly fallback: string
  /** Compare two ordering keys as this language orders them. */
  readonly compareKeys: (a: string, b: string) => number
  /** The ordering key of a title: bounded ({@link boundOrderKey}), so a cursor can always carry it. */
  shown(title: IndexedTitle): string
  key(title: IndexedTitle): string
  fold(title: IndexedTitle): string
  /** The place of a title in A–Z order; unique, so it orders a list on its own. */
  rank(title: IndexedTitle): number
  /** The folded title of each child as shown, in the order of `index.children`; built on first use. */
  childFolds(): readonly string[]
}

interface TitleText {
  readonly shown: string
  readonly key: string
  readonly fold: string
}

/** The title of `entry` in the language asked for, else the server's, else the stored one. */
export function shownTitleOf(
  entry: Pick<IndexedTitle | IndexedChild, 'title' | 'titles'>,
  requested: string | undefined,
  fallback: string,
): string {
  for (const key of [languageKey(requested), languageKey(fallback)]) {
    const found = key === undefined ? undefined : entry.titles[key]
    if (found !== undefined) return found
  }
  return entry.title
}

/**
 * The most UTF-16 units of a title that order it. A cursor carries this key, and the capability
 * bounds a cursor at 600 characters: 40 units are at most 240 bytes however they are escaped,
 * which with an item id and the rest stays under it. Titles equal up to here are ordered by id,
 * in the list and in the cursor alike, so the two can never disagree.
 */
export const ORDER_KEY_UNITS = 40

/** `key` cut at {@link ORDER_KEY_UNITS}. A pair cut in half still orders: keys are compared, never shown. */
export function boundOrderKey(key: string): string {
  return key.slice(0, ORDER_KEY_UNITS)
}

export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function buildLanguageText(
  index: LibraryIndex,
  requested: string | undefined,
  fallback: string,
): LanguageText {
  const collator = new Intl.Collator(languageKey(requested) ?? 'en', {
    sensitivity: 'base',
    numeric: true,
  })
  const texts = new Map<string, TitleText>()
  for (const title of index.titles) {
    const shown = shownTitleOf(title, requested, fallback)
    texts.set(title.id, {
      shown,
      key: boundOrderKey(sortKey(shown)),
      fold: shown === title.title ? title.fold : foldTitle(shown),
    })
  }
  const keyOf = (id: string): string => texts.get(id)?.key ?? ''
  const ranks = new Map<string, number>()
  index.titles
    .map((title) => title.id)
    .toSorted((a, b) => collator.compare(keyOf(a), keyOf(b)) || compareIds(a, b))
    .forEach((id, place) => ranks.set(id, place))
  let childFolds: readonly string[] | null = null
  return {
    requested,
    fallback,
    compareKeys: (a, b) => collator.compare(a, b),
    shown: (title) => texts.get(title.id)?.shown ?? title.title,
    key: (title) => keyOf(title.id),
    fold: (title) => texts.get(title.id)?.fold ?? title.fold,
    rank: (title) => ranks.get(title.id) ?? Number.MAX_SAFE_INTEGER,
    childFolds: () => {
      childFolds ??= index.children.map((child) => {
        const shown = shownTitleOf(child, requested, fallback)
        return shown === child.title ? child.fold : foldTitle(shown)
      })
      return childFolds
    },
  }
}

interface HeldText {
  readonly index: LibraryIndex
  readonly text: LanguageText
}

/** How many languages are kept for one index. */
export const LANGUAGES_KEPT = 4

/** The texts of the index per language, kept until the index changes. */
export class LanguageTexts {
  private readonly held = new Map<string, HeldText>()

  constructor(private readonly fallback: () => string) {}

  of(index: LibraryIndex, requested: string | undefined): LanguageText {
    const fallback = this.fallback()
    const cacheKey = `${languageKey(requested) ?? ''}\u0000${languageKey(fallback) ?? ''}`
    const held = this.held.get(cacheKey)
    if (held !== undefined && held.index === index) return held.text
    for (const [key, entry] of this.held) {
      if (entry.index !== index) this.held.delete(key)
    }
    const text = buildLanguageText(index, requested, fallback)
    this.held.set(cacheKey, { index, text })
    for (const oldest of this.held.keys()) {
      if (this.held.size <= LANGUAGES_KEPT) break
      this.held.delete(oldest)
    }
    return text
  }
}
