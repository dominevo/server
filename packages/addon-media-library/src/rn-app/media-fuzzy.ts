/**
 * media-fuzzy — the search of what is already on the device. The kit's `fuzzySearch` (host API 33)
 * forgives a typing mistake and puts the best match first; an older viewer has only `matchesQuery`,
 * which wants the letters as they are written and keeps the order.
 */
import * as ViewerKit from '@dominevo/viewer-kit'

declare module '@dominevo/viewer-kit' {
  /** Absent before host API 33. An empty query answers every item, in order. */
  export const fuzzySearch:
    | (<T>(
        items: readonly T[],
        query: string,
        textOf: (item: T) => string | readonly (string | null | undefined)[],
      ) => readonly T[])
    | undefined
}

export function matching<T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => string | readonly string[],
): readonly T[] {
  return typeof ViewerKit.fuzzySearch === 'function'
    ? ViewerKit.fuzzySearch(items, query, textOf)
    : items.filter((item) =>
        [textOf(item)].flat().some((words) => ViewerKit.matchesQuery(words, query)),
      )
}
