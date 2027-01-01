/**
 * use-collections — the reads and the writes of collections of films over the hub. As in `use-catalogue`,
 * a read that is not answered throws, so it is never taken for "none", and a collection is shown as
 * followed only from the hub's answer. One write per collection at a time.
 *
 * Whether the household follows a collection is an administrator's to know and to change; the films of
 * one, as far as they may see them, are anybody's.
 */
import { useCallback, useMemo } from 'react'
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import type {
  MediaCollection,
  MediaCollectionFollowed,
  MediaCollectionHit,
  MediaMovieCollection,
} from '@dominevo/types'
import { parseList, refusalOf } from './media-catalogue.js'
import {
  parseCollection,
  parseCollectionFollowed,
  parseCollectionHit,
  parseMovieCollection,
} from './media-collections.js'
import {
  ask,
  CATALOGUE_KEY,
  COLLECTIONS_KEY,
  FRESH_MS,
  readFollowsAgain,
  SEARCH_DEADLINE_MS,
  type CapClient,
} from './use-catalogue.js'
import { MEDIA_CAP } from './use-media.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

const LIST_KEY = [...COLLECTIONS_KEY, 'list'] as const
const oneKey = (collectionId: number) => [...COLLECTIONS_KEY, 'one', collectionId] as const
const HITS_KEY = [...CATALOGUE_KEY, 'collection-hits'] as const
const WRITE_KEY = [...CATALOGUE_KEY, 'collection-write'] as const

const known = <T>(value: T | null, method: string): T => {
  if (value === null) throw new Error(`${method}: unreadable answer`)
  return value
}

/** The followed collections. */
export function useCollections(enabled: boolean): UseQueryResult<readonly MediaCollection[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: LIST_KEY,
    enabled,
    staleTime: FRESH_MS,
    queryFn: async () => parseList(await ask(client, 'listCollections', {}), parseCollection),
  })
}

/** One collection, followed or not. The hub may have to ask the online database first. */
export function useCollection(collectionId: number): UseQueryResult<MediaCollection> {
  const client = useCapClient()
  return useQuery({
    queryKey: oneKey(collectionId),
    staleTime: FRESH_MS,
    queryFn: async () =>
      known(
        parseCollection(await ask(client, 'getCollection', { collectionId }, SEARCH_DEADLINE_MS)),
        'getCollection',
      ),
  })
}

/** The collection a film of the library is part of, when it is of one. */
export function useMovieCollection(
  itemId: string,
  enabled = true,
): UseQueryResult<MediaMovieCollection> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...COLLECTIONS_KEY, 'of-movie', itemId],
    enabled,
    staleTime: FRESH_MS,
    queryFn: async () =>
      known(
        parseMovieCollection(
          await ask(client, 'getMovieCollection', { itemId }, SEARCH_DEADLINE_MS),
        ),
        'getMovieCollection',
      ),
  })
}

/** Collections by name, followed or not. A refusal is not asked again by itself. */
export function useCollectionHits(term: string): UseQueryResult<readonly MediaCollectionHit[]> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...HITS_KEY, term],
    enabled: term.length > 0,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      parseList(
        await ask(client, 'searchCollections', { term }, SEARCH_DEADLINE_MS),
        parseCollectionHit,
      ),
  })
}

/** What a write is about. */
interface CollectionWrite {
  readonly what: 'follow' | 'unfollow' | 'refresh'
  readonly collectionId: number
  readonly name: string
}

type Written =
  | { readonly what: 'followed'; readonly result: MediaCollectionFollowed }
  | { readonly what: 'refreshed'; readonly collection: MediaCollection }
  | { readonly what: 'unfollowed' }

function isWrite(value: unknown): value is CollectionWrite {
  return typeof value === 'object' && value !== null && 'collectionId' in value && 'what' in value
}

async function send(client: CapClient, write: CollectionWrite): Promise<Written> {
  const { collectionId } = write
  const call = (method: string): Promise<unknown> =>
    client.mutate(MEDIA_CAP, method, { collectionId })
  if (write.what === 'unfollow') {
    const raw = await call('unfollowCollection')
    // `removed: false` is an answer too: nobody follows it any more.
    if (typeof raw !== 'object' || raw === null || !('removed' in raw))
      throw new Error('unfollow not confirmed')
    return { what: 'unfollowed' }
  }
  if (write.what === 'refresh')
    return {
      what: 'refreshed',
      collection: known(parseCollection(await call('refreshCollection')), 'refreshCollection'),
    }
  const result = known(parseCollectionFollowed(await call('followCollection')), 'followCollection')
  if (result.collection.collectionId !== collectionId || !result.collection.followed)
    throw new Error('follow not confirmed')
  return { what: 'followed', result }
}

const FAILED = {
  follow: 'media.catalogue.followFailed',
  unfollow: 'media.catalogue.unfollowFailed',
  refresh: 'media.collection.refreshFailed',
} as const

/** What names a collection for a write. */
export type CollectionRef = Pick<MediaCollection, 'collectionId' | 'name'>

export interface CollectionWrites {
  /** The collections a write is under way for. */
  readonly pending: ReadonlySet<number>
  readonly follow: (
    collection: CollectionRef,
    onDone?: (added: MediaCollectionFollowed['added']) => void,
  ) => void
  readonly unfollow: (collection: CollectionRef, onDone?: () => void) => void
  /** Has the hub read a followed one online now. */
  readonly refresh: (collection: CollectionRef) => void
}

export function useCollectionWrites(): CollectionWrites {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const notice = useMediaNotice()
  const t = useMediaT()
  const { mutate } = useMutation({
    mutationKey: WRITE_KEY,
    mutationFn: (write: CollectionWrite) => send(client, write),
    onSuccess: async (written, { collectionId }) => {
      // A list asked before the write would come back without it.
      await queryClient.cancelQueries({ queryKey: COLLECTIONS_KEY })
      const now =
        written.what === 'followed'
          ? written.result.collection
          : written.what === 'refreshed'
            ? written.collection
            : null
      if (now !== null) queryClient.setQueryData<MediaCollection>(oneKey(collectionId), now)
      queryClient.setQueryData<readonly MediaCollection[]>(LIST_KEY, (list) =>
        list === undefined
          ? undefined
          : [
              ...list.filter((one) => one.collectionId !== collectionId),
              ...(now === null ? [] : [now]),
            ],
      )
      queryClient.setQueriesData<readonly MediaCollectionHit[]>({ queryKey: HITS_KEY }, (hits) =>
        hits?.map((hit) =>
          hit.collectionId === collectionId ? { ...hit, followed: now !== null } : hit,
        ),
      )
    },
    onError: (error, write) =>
      notice({
        title:
          refusalOf(error) === 'not-configured'
            ? t('media.catalogue.notConfigured')
            : t(FAILED[write.what], { title: write.name }),
      }),
    // Also after a failure: the hub may have done what it did not manage to say.
    onSettled: () => readFollowsAgain(queryClient),
  })
  const writing = useMutationState({
    filters: { mutationKey: WRITE_KEY, status: 'pending' },
    select: ({ state }) => (isWrite(state.variables) ? state.variables.collectionId : null),
  })
  const pending = useMemo(
    () => new Set(writing.filter((id) => id !== null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [writing.join('\n')],
  )
  const start = useCallback(
    (write: CollectionWrite, onDone: (written: Written) => void = () => undefined): void => {
      const busy = queryClient
        .getMutationCache()
        .findAll({ mutationKey: WRITE_KEY, status: 'pending' })
        .some(
          ({ state }) =>
            isWrite(state.variables) && state.variables.collectionId === write.collectionId,
        )
      if (!busy) mutate(write, { onSuccess: onDone })
    },
    [queryClient, mutate],
  )
  return useMemo(
    () => ({
      pending,
      follow: ({ collectionId, name }, onDone) =>
        start({ what: 'follow', collectionId, name }, (written) => {
          if (written.what === 'followed') onDone?.(written.result.added)
        }),
      unfollow: ({ collectionId, name }, onDone) =>
        start({ what: 'unfollow', collectionId, name }, () => onDone?.()),
      refresh: ({ collectionId, name }) => start({ what: 'refresh', collectionId, name }),
    }),
    [pending, start],
  )
}
