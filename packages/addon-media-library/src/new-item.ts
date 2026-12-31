import { foldTitle, sortKey } from './naming.js'
import type { ItemRow } from './rows.js'

/** An item as a source reports it, before it is written. */
export type NewItem = Omit<ItemRow, 'addedAt' | 'recentAt' | 'seenAt'> & {
  readonly addedHint: number | null
  /** True when `title` was made up (`Episode 3`, `Show S1E3`) so any real title may replace it. */
  readonly titlePlaceholder: boolean
}

export function newItem(
  base: Partial<NewItem> & Pick<NewItem, 'id' | 'kind' | 'title' | 'sourceId' | 'topLevel'>,
): NewItem {
  return {
    parentId: null,
    sortTitle: sortKey(base.title),
    titleFold: foldTitle(base.title),
    year: null,
    seasonNumber: null,
    episodeNumber: null,
    overview: null,
    // Always present: an upsert batch must name the same columns for every row.
    translations: null,
    details: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    seasonPosters: null,
    filePath: null,
    publishedAt: null,
    matchSource: null,
    matchRev: null,
    sourceSays: null,
    addedHint: null,
    titlePlaceholder: false,
    ...base,
  }
}
