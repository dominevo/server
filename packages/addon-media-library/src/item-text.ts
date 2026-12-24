import { sortKey } from './naming.js'
import type { ItemRow } from './rows.js'

/** The text of an item as one reader sees it. */
export interface ItemText {
  readonly title: string
  readonly overview: string | null
}

/**
 * A language tag as the translations are keyed: lower-case, region dropped (`it-IT` is `it`).
 * `undefined` for an absent or empty tag.
 */
export function languageKey(tag: string | undefined): string | undefined {
  const primary = tag?.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  return primary === '' ? undefined : primary
}

/**
 * The text of `row` for a reader: the language they asked for, else the server's default language,
 * else the base text stored with the item. Each field falls through on its own, so a language that
 * translated the title and not the overview still gives the title.
 */
export function resolveItemText(
  row: Pick<ItemRow, 'title' | 'overview' | 'translations'>,
  requested: string | undefined,
  serverDefault: string,
): ItemText {
  let title: string | null = null
  let overview: string | null = null
  for (const key of [languageKey(requested), languageKey(serverDefault)]) {
    const entry = key === undefined ? undefined : row.translations?.[key]
    title ??= entry?.title ?? null
    overview ??= entry?.overview ?? null
  }
  return { title: title ?? row.title, overview: overview ?? row.overview }
}

/**
 * `rows` in A–Z order of the title each reader sees (`resolveItemText`, minus a leading article), compared with the
 * collator of the reader's language (`en` when none). A stable sort: equal titles keep the order
 * the rows came in (the caller's read order: item id for `queryAllItems`), so a page cut is deterministic.
 */
export function sortByShownTitle<T extends Pick<ItemRow, 'title' | 'overview' | 'translations'>>(
  rows: readonly T[],
  requested: string | undefined,
  serverDefault: string,
): T[] {
  const collator = new Intl.Collator(languageKey(requested) ?? 'en', {
    sensitivity: 'base',
    numeric: true,
  })
  const keys = new Map(
    rows.map((row) => [row, sortKey(resolveItemText(row, requested, serverDefault).title)]),
  )
  return rows.toSorted((a, b) => collator.compare(keys.get(a) ?? '', keys.get(b) ?? ''))
}

/** Genre names: the language asked for, else the server's, else whichever language the source answered. */
export function genresIn(
  genres: Readonly<Record<string, readonly string[]>>,
  requested: string | undefined,
  serverDefault: string,
): readonly string[] {
  for (const key of [languageKey(requested), languageKey(serverDefault)]) {
    const found = key === undefined ? undefined : genres[key]
    if (found !== undefined) return found
  }
  return Object.values(genres)[0] ?? []
}
