/**
 * use-catalogue — the reads and the writes of the Catalogue section over the hub's follow list. Every
 * read is its own query and throws when the hub does not answer, so a list that could not be read is
 * said to be so and never drawn as an empty one. They are an administrator's calls: a person the
 * kit has not confirmed as one is asked for the first list only, and the hub answers or refuses.
 *
 * A follow is shown as done only from the hub's answer. One write per title at a time: what is on its
 * way is read from the mutation cache at the tap, so a second tap, here or on a page mounted
 * meanwhile, starts nothing.
 */
import { useCallback, useMemo } from 'react'
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import type { Followed, FollowCalendarItem, FollowEpisode } from '@dominevo/types'
import {
  CALENDAR_DAYS,
  parseCalendarItem,
  parseFollowed,
  parseHit,
  parseList,
  refusalOf,
  titleKey,
  type CatalogueHit,
  type TitleKind,
} from './media-catalogue.js'
import { parseFollowEpisode } from './media-followed.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

const DEADLINE_MS = 12_000
/** The online database answers a search, through the hub, more slowly than the library. */
export const SEARCH_DEADLINE_MS = 20_000
/** The lists change when a file lands or a day ends: a return to the page within this asks nothing. */
export const FRESH_MS = 30_000

export const CATALOGUE_KEY = [...MEDIA_KEY, 'catalogue'] as const
const FOLLOWED_KEY = [...CATALOGUE_KEY, 'followed'] as const
/** Every read of a collection: where its films stand changes with each follow (`use-collections`). */
export const COLLECTIONS_KEY = [...CATALOGUE_KEY, 'collections'] as const
const CALENDAR_KEY = [...CATALOGUE_KEY, 'calendar'] as const
const EPISODES_KEY = [...CATALOGUE_KEY, 'episodes'] as const
const HITS_KEY = [...CATALOGUE_KEY, 'hits'] as const
const WRITE_KEY = [...CATALOGUE_KEY, 'write'] as const

/** The method each kind of title is searched with. */
const SEARCH_METHOD = { series: 'searchSeries', movie: 'lookupMovies' } as const

export type CapClient = ReturnType<typeof useCapClient>

export async function ask(
  client: CapClient,
  method: string,
  input: Readonly<Record<string, unknown>>,
  deadlineMs = DEADLINE_MS,
): Promise<unknown> {
  const raw = await client.query(MEDIA_CAP, method, input, { deadlineMs })
  // A hub that does not have the method answers nothing: that is not an empty list.
  if (raw === null || raw === undefined) throw new Error(`${method} not available`)
  return raw
}

export function useFollowed(enabled: boolean): UseQueryResult<readonly Followed[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: FOLLOWED_KEY,
    enabled,
    staleTime: FRESH_MS,
    queryFn: async () => parseList(await ask(client, 'listFollowed', {}), parseFollowed),
  })
}

export function useFollowCalendar(enabled: boolean): UseQueryResult<readonly FollowCalendarItem[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: CALENDAR_KEY,
    enabled,
    staleTime: FRESH_MS,
    queryFn: async () =>
      parseList(
        await ask(client, 'calendar', { days: CALENDAR_DAYS, includeToday: true }),
        parseCalendarItem,
      ),
  })
}

/** Every episode of a followed series, out or not, and whether the library holds it. `null` asks nothing. */
export function useFollowEpisodes(
  followId: string | null,
): UseQueryResult<readonly FollowEpisode[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...EPISODES_KEY, followId],
    enabled: followId !== null,
    staleTime: FRESH_MS,
    queryFn: async () =>
      parseList(await ask(client, 'followEpisodes', { followId }), parseFollowEpisode),
  })
}

/** Titles of one kind that can be followed, in the library or not. A refusal is not asked again by itself. */
export function useTitleHits(
  kind: TitleKind,
  term: string,
): UseQueryResult<readonly CatalogueHit[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...HITS_KEY, kind, term],
    enabled: term.length > 0,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      parseList(
        await ask(client, SEARCH_METHOD[kind], { term }, SEARCH_DEADLINE_MS),
        parseHit(kind),
      ),
  })
}

/** What a write is about. `key` names the title, so two writes on one never overlap. */
type CatalogueWrite =
  | {
      readonly what: 'follow'
      readonly key: string
      readonly kind: TitleKind
      readonly tmdbId: number
      readonly title: string
      readonly fromSeason?: number
    }
  | {
      readonly what: 'unfollow'
      readonly key: string
      readonly id: string
      readonly title: string
    }

type Written =
  | { readonly what: 'followed'; readonly entry: Followed }
  | { readonly what: 'unfollowed'; readonly id: string }

function isWrite(value: unknown): value is CatalogueWrite {
  return typeof value === 'object' && value !== null && 'key' in value && 'what' in value
}

async function send(client: CapClient, write: CatalogueWrite): Promise<Written> {
  if (write.what === 'unfollow') {
    const raw = await client.mutate(MEDIA_CAP, 'unfollow', { id: write.id })
    // `removed: false` is an answer too: nobody follows it any more.
    if (typeof raw !== 'object' || raw === null || !('removed' in raw))
      throw new Error('unfollow not confirmed')
    return { what: 'unfollowed', id: write.id }
  }
  const entry = parseFollowed(
    await client.mutate(MEDIA_CAP, 'follow', {
      kind: write.kind,
      tmdbId: write.tmdbId,
      ...(write.fromSeason === undefined ? {} : { fromSeason: write.fromSeason }),
    }),
  )
  if (entry === null || titleKey(entry.kind, entry.tmdbId) !== write.key)
    throw new Error('follow not confirmed')
  return { what: 'followed', entry }
}

const byTitle = (a: Followed, b: Followed): number => a.title.localeCompare(b.title)

/** Puts the hub's answer in the lists at once. A list that was never read stays unread. */
function keepWritten(queryClient: QueryClient, key: string, written: Written): void {
  const without = (list: readonly Followed[]): readonly Followed[] =>
    list.filter((entry) => titleKey(entry.kind, entry.tmdbId) !== key)
  queryClient.setQueryData<readonly Followed[]>(FOLLOWED_KEY, (list) =>
    list === undefined
      ? undefined
      : written.what === 'followed'
        ? [...without(list), written.entry].sort(byTitle)
        : without(list),
  )
  queryClient.setQueriesData<readonly CatalogueHit[]>({ queryKey: HITS_KEY }, (hits) =>
    hits?.map((hit) =>
      titleKey(hit.kind, hit.tmdbId) === key
        ? { ...hit, followed: written.what === 'followed' }
        : hit,
    ),
  )
  if (written.what !== 'unfollowed') return
  queryClient.setQueryData<readonly FollowCalendarItem[]>(CALENDAR_KEY, (rows) =>
    rows?.filter((row) => row.followId !== written.id),
  )
}

/** The lists a follow stands in. It ends when the collections on screen are read: their rows then say it. */
export function readFollowsAgain(queryClient: QueryClient): Promise<void> {
  void queryClient.invalidateQueries({ queryKey: FOLLOWED_KEY })
  void queryClient.invalidateQueries({ queryKey: CALENDAR_KEY })
  return queryClient.invalidateQueries({ queryKey: COLLECTIONS_KEY })
}

/** What follows a write, if who asked for it is still on screen. */
export interface WriteThen {
  /** The hub said so. */
  readonly onDone: () => void
  /** It refused, or did not answer: whether it was done is not known. */
  readonly onFailed: () => void
}

/** What names a followed title for a write. */
export type ReleasedTitle = Pick<Followed, 'id' | 'tmdbId' | 'title'> & { readonly kind: TitleKind }

export interface CatalogueWrites {
  /** The titles (`titleKey`) a write is under way for. */
  readonly pending: ReadonlySet<string>
  readonly follow: (
    title: { readonly kind: TitleKind; readonly tmdbId: number; readonly title: string },
    fromSeason?: number,
  ) => void
  readonly unfollow: (entry: ReleasedTitle, then?: WriteThen) => void
}

export function useCatalogueWrites(): CatalogueWrites {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const notice = useMediaNotice()
  const t = useMediaT()
  const { mutate } = useMutation({
    mutationKey: WRITE_KEY,
    mutationFn: (write: CatalogueWrite) => send(client, write),
    onSuccess: async (written, write) => {
      // A list asked before the write would come back without it.
      await queryClient.cancelQueries({ queryKey: FOLLOWED_KEY })
      keepWritten(queryClient, write.key, written)
    },
    onError: (error, write) => {
      const failed =
        write.what === 'follow' ? 'media.catalogue.followFailed' : 'media.catalogue.unfollowFailed'
      notice({
        title:
          refusalOf(error) === 'not-configured'
            ? t('media.catalogue.notConfigured')
            : t(failed, { title: write.title }),
      })
    },
    // Also after a failure: the hub may have done what it did not manage to say.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: EPISODES_KEY })
      void queryClient.invalidateQueries({ queryKey: [...MEDIA_KEY, 'absent-episodes'] })
      return readFollowsAgain(queryClient)
    },
  })
  const writing = useMutationState({
    filters: { mutationKey: WRITE_KEY, status: 'pending' },
    select: (mutation) => (isWrite(mutation.state.variables) ? mutation.state.variables.key : null),
  })
  const pending = useMemo(
    () => new Set(writing.filter((key) => key !== null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [writing.join('\n')],
  )
  const start = useCallback(
    (write: CatalogueWrite, then?: WriteThen): void => {
      const busy = queryClient
        .getMutationCache()
        .findAll({ mutationKey: WRITE_KEY, status: 'pending' })
        .some(({ state }) => isWrite(state.variables) && state.variables.key === write.key)
      if (!busy)
        mutate(write, then === undefined ? {} : { onSuccess: then.onDone, onError: then.onFailed })
    },
    [queryClient, mutate],
  )
  return useMemo(
    () => ({
      pending,
      follow: ({ kind, tmdbId, title }, fromSeason) =>
        start({
          what: 'follow',
          key: titleKey(kind, tmdbId),
          kind,
          tmdbId,
          title,
          ...(fromSeason === undefined ? {} : { fromSeason }),
        }),
      unfollow: (entry, then) =>
        start(
          {
            what: 'unfollow',
            key: titleKey(entry.kind, entry.tmdbId),
            id: entry.id,
            title: entry.title,
          },
          then,
        ),
    }),
    [pending, start],
  )
}
