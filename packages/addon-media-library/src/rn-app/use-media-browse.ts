/**
 * use-media-browse — the hooks of the lists and of the search: the choice a person made in a
 * section (kept on this device, per hub and person), the pages the hub answers for it, and the
 * grouped search. A hub without the newer methods is read through the older ones.
 */
import { useCallback, useMemo, useState } from 'react'
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import * as ViewerKit from '@dominevo/viewer-kit'
import {
  DEFAULT_CHOICE,
  SEARCH_ALL_SIZE,
  SEARCH_GROUP_SIZE,
  browseInput,
  isMissingMethod,
  legacyPage,
  legacyResults,
  parseBrowsePage,
  parseChoice,
  parseSearchResults,
  serializeChoice,
  type BrowseChoice,
  type BrowsePage,
  type BrowseScope,
  type MediaBrowseSection,
  type SearchResults,
} from './media-browse.js'
import { withMediaLanguage } from './media-language.js'
import { parsePage, parseSummaryList } from './media-model.js'
import {
  BROWSE_KEY,
  BROWSE_PAGE_LIMIT,
  MEDIA_CAP,
  MEDIA_KEY,
  useMediaLanguage,
} from './use-media.js'

const { useCapClient, useKitStorage } = ViewerKit

const DEADLINE_MS = 12_000
const CHOICE_NAMESPACE = 'media-browse'
/** Outside `MEDIA_KEY`: a write to the library must not re-read a choice from storage. */
const CHOICE_KEY = ['plugin', 'media-browse-choice'] as const

type CapClient = ReturnType<typeof useCapClient>

/**
 * The answer of a method, or `null` when this hub does not have the method — and only then. The
 * shell answers `null` for a method the hub does not expose and THROWS on a deadline or any other
 * failure, so a hub that is slow or restarting is an error on screen, never the older list.
 */
export async function askLibrary(
  client: CapClient,
  method: string,
  input: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  try {
    const raw = await client.query(MEDIA_CAP, method, input, { deadlineMs: DEADLINE_MS })
    return raw ?? null
  } catch (error) {
    if (isMissingMethod(error)) return null
    throw error
  }
}

export interface BrowseChoiceState {
  readonly choice: BrowseChoice
  /** False until the stored choice was read: the list waits for it instead of loading twice. */
  readonly ready: boolean
  readonly setChoice: (next: BrowseChoice) => void
}

/**
 * The order and the filters of one section, remembered on this device. A list that is not a
 * section (the titles of one person, the list behind a shelf) passes `remembered: false`: its
 * choice starts at `initial`, lasts as long as the screen, and is never stored under a key every
 * such list would share.
 */
export function useBrowseChoice(
  section: string,
  remembered = true,
  initial: BrowseChoice = DEFAULT_CHOICE,
): BrowseChoiceState {
  const storage = useKitStorage(CHOICE_NAMESPACE)
  const queryClient = useQueryClient()
  const queryKey = useMemo(() => [...CHOICE_KEY, section], [section])
  const [own, setOwn] = useState<BrowseChoice>(initial)
  const stored = useQuery({
    queryKey,
    enabled: remembered && storage.ready,
    staleTime: Number.POSITIVE_INFINITY,
    // Storage that cannot be read is "nothing chosen", never a list that does not open.
    queryFn: async () => parseChoice(await storage.getItem(section).catch(() => null)),
  })
  const setChoice = useCallback(
    (next: BrowseChoice) => {
      if (!remembered) {
        setOwn(next)
        return
      }
      queryClient.setQueryData(queryKey, next)
      void storage.setItem(section, serializeChoice(next)).catch(() => undefined)
    },
    [remembered, queryClient, queryKey, storage, section],
  )
  if (!remembered) return { choice: own, ready: true, setChoice }
  return { choice: stored.data ?? DEFAULT_CHOICE, ready: stored.data !== undefined, setChoice }
}

const LEGACY_METHOD: Readonly<Record<MediaBrowseSection, string | null>> = {
  series: 'listSeries',
  movies: 'listMovies',
  videos: 'listVideos',
  titles: null,
}

export interface BrowsePagesAsk {
  readonly section: MediaBrowseSection
  readonly choice: BrowseChoice
  readonly personId: number | null
  /** The shelf whose full list this is; absent for a section. */
  readonly scope?: BrowseScope
  /** Where the first page starts: a letter's cursor, or `null` for the top. */
  readonly from: string | null
  readonly enabled: boolean
}

export type BrowsePagesResult = UseInfiniteQueryResult<InfiniteData<BrowsePage>>

/** The pages of a section under a choice, one more each time the list reaches its end. */
export function useBrowsePages(request: BrowsePagesAsk): BrowsePagesResult {
  const client = useCapClient()
  const language = useMediaLanguage()
  const { section, choice, personId, from, scope = {} } = request
  return useInfiniteQuery({
    queryKey: [...BROWSE_KEY, section, personId, language, serializeChoice(choice), from, scope],
    enabled: request.enabled,
    placeholderData: keepPreviousData,
    initialPageParam: from,
    getNextPageParam: (last: BrowsePage) => last.nextCursor ?? undefined,
    queryFn: async ({ pageParam }): Promise<BrowsePage> => {
      const raw = await askLibrary(
        client,
        'browse',
        withMediaLanguage(
          browseInput({ section, choice, personId, scope, cursor: pageParam }),
          language,
        ),
      )
      if (raw !== null) {
        const page = parseBrowsePage(raw)
        if (page === null) throw new Error('unreadable page')
        return page
      }
      const method = LEGACY_METHOD[section]
      if (method === null) throw new Error('media library not available')
      const whole = parsePage(
        await askLibrary(client, method, withMediaLanguage({ limit: BROWSE_PAGE_LIMIT }, language)),
      )
      if (whole === null) throw new Error('media library not available')
      return legacyPage(whole.items)
    },
  })
}

/**
 * Titles, people and episodes for a query, `limit` of each; the previous answer stays while the
 * next one loads. An answer belongs to the text it was asked for: one that arrives late is kept
 * under its own text and never drawn over a newer one.
 */
export function useLibrarySearch(
  query: string,
  limit: number = SEARCH_GROUP_SIZE,
  enabled = true,
): UseQueryResult<SearchResults> {
  const client = useCapClient()
  const language = useMediaLanguage()
  const trimmed = query.trim()
  return useQuery({
    queryKey: [...MEDIA_KEY, 'search-library', trimmed, language, limit],
    enabled: enabled && trimmed.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<SearchResults> => {
      const raw = await askLibrary(
        client,
        'searchLibrary',
        withMediaLanguage({ query: trimmed, limit }, language),
      )
      if (raw !== null) {
        const results = parseSearchResults(raw)
        if (results === null) throw new Error('unreadable search answer')
        return results
      }
      const older = await askLibrary(
        client,
        'search',
        withMediaLanguage({ query: trimmed, limit: SEARCH_ALL_SIZE }, language),
      )
      if (older === null) throw new Error('media library not available')
      return legacyResults(parseSummaryList(older))
    },
  })
}
