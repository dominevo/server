/**
 * use-media-home — the hooks behind the shelves of the home that the hub's browse cuts from the
 * library, and the whole of My list. None of them lives under the browse key: a watched mark
 * re-asks them, because it moves a title out of a shelf.
 */
import {
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import {
  BROWSE_PAGE_SIZE,
  browseInput,
  parseBrowsePage,
  serializeChoice,
  type BrowsePage,
} from './media-browse.js'
import { comedyGenre, listPreset, type ListPreset } from './media-home.js'
import { withMediaLanguage } from './media-language.js'
import { parsePage, type MediaItemPage } from './media-model.js'
import { askLibrary } from './use-media-browse.js'
import { HOME_ROW_LIMIT, MEDIA_KEY, useMediaLanguage } from './use-media.js'

/**
 * One row's worth of a browse. `null` is an answer: this hub has no browse, so it has no such
 * shelf either. A failure is the query's error and never an empty shelf.
 */
export function useShelf(
  preset: ListPreset | null,
  limit: number = HOME_ROW_LIMIT,
): UseQueryResult<BrowsePage | null> {
  const client = useCapClient()
  const language = useMediaLanguage()
  return useQuery({
    queryKey: [
      ...MEDIA_KEY,
      'shelf',
      preset?.section ?? null,
      preset === null ? null : serializeChoice(preset.choice),
      preset?.scope ?? null,
      limit,
      language,
    ],
    enabled: preset !== null,
    queryFn: async (): Promise<BrowsePage | null> => {
      if (preset === null) return null
      const raw = await askLibrary(
        client,
        'browse',
        withMediaLanguage(
          browseInput({ ...preset, personId: null, cursor: null, limit }),
          language,
        ),
      )
      if (raw === null) return null
      const page = parseBrowsePage(raw)
      if (page === null) throw new Error('unreadable page')
      return page
    },
  })
}

export interface HomeShelves {
  readonly movies: BrowsePage | null
  readonly comedies: BrowsePage | null
  /** The comedy genre as the library spells it. */
  readonly comedy: string | null
  readonly series: BrowsePage | null
  /** The hub answered that it can browse: a shelf then has a full list behind it. */
  readonly canBrowse: boolean
  /** The ones still on their way. Comedies wait for the films, which say how the genre is spelt. */
  readonly waiting: {
    readonly movies: boolean
    readonly comedies: boolean
    readonly series: boolean
  }
}

/** The home's own shelves. Each stands alone: one that fails or is empty is simply not there. */
export function useHomeShelves(): HomeShelves {
  const movies = useShelf(listPreset({ id: 'unwatched-movies' }))
  const comedy = comedyGenre(movies.data?.facets.genres ?? [])
  const comedies = useShelf(comedy === null ? null : listPreset({ id: 'comedies', genre: comedy }))
  const series = useShelf(listPreset({ id: 'series-to-finish' }))
  return {
    movies: movies.data ?? null,
    comedies: comedies.data ?? null,
    comedy,
    series: series.data ?? null,
    canBrowse: (movies.data ?? series.data ?? null) !== null,
    waiting: {
      movies: movies.isPending,
      comedies: movies.isPending || (comedy !== null && comedies.isPending),
      series: series.isPending,
    },
  }
}

/** The whole of the caller's My list, the latest added first, one page at a time. */
export function useMyList(): UseInfiniteQueryResult<InfiniteData<MediaItemPage>> {
  const client = useCapClient()
  const language = useMediaLanguage()
  return useInfiniteQuery({
    queryKey: [...MEDIA_KEY, 'my-list', language],
    initialPageParam: 0,
    getNextPageParam: (last: MediaItemPage, all: readonly MediaItemPage[]) => {
      const read = all.reduce((sum, page) => sum + page.items.length, 0)
      return last.items.length > 0 && read < last.total ? read : undefined
    },
    queryFn: async ({ pageParam }): Promise<MediaItemPage> => {
      const raw = await askLibrary(
        client,
        'listWatchlist',
        withMediaLanguage({ offset: pageParam, limit: BROWSE_PAGE_SIZE }, language),
      )
      const page = parsePage(raw)
      if (page === null) throw new Error('media library not available')
      return page
    },
  })
}
