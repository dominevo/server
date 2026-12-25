/**
 * use-age-limits — the age limits on the hub: the signed-in person's own (read only) and, for an
 * administrator, everybody's. A hub that has no limits answers `null`, which is an answer; a read that
 * failed or cannot be understood throws, and the screen says so.
 */
import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import {
  isUnreadableLimit,
  parseAgeLimits,
  parseMyAgeLimit,
  parsePersonAge,
  type AgePatch,
  type MediaAgeLimits,
  type MyAge,
  type PersonAge,
} from './media-age.js'
import { askLibrary } from './use-media-browse.js'
import { useMyUserId } from './use-media-cast.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'

const LIMITS_KEY = [...MEDIA_KEY, 'age-limits'] as const
const MINE_KEY = [...MEDIA_KEY, 'my-age-limit'] as const
/** An administrator can change it at any time; a screen opened later than this asks again. */
const MINE_FRESH_MS = 30_000

export interface MyAgeHandle {
  readonly mine: MyAge
  readonly retry: () => void
}

export function useMyAge(): MyAgeHandle {
  const client = useCapClient()
  // One entry per person: a limit read for one is never shown to the next one signed in here.
  const userId = useMyUserId()
  const query = useQuery({
    queryKey: [...MINE_KEY, userId],
    staleTime: MINE_FRESH_MS,
    queryFn: async () => {
      const raw = await askLibrary(client, 'getAgeLimit', {})
      if (raw === null) return null
      const limit = parseMyAgeLimit(raw)
      if (limit === null) throw new Error('unreadable answer to getAgeLimit')
      return limit
    },
  })
  const { data, isError, error, refetch } = query
  const retry = useCallback(() => void refetch(), [refetch])
  if (isError) return { mine: { kind: isUnreadableLimit(error) ? 'unreadable' : 'failed' }, retry }
  if (data === undefined) return { mine: { kind: 'pending' }, retry }
  if (data === null || data.maxAge === null) return { mine: { kind: 'none' }, retry }
  return { mine: { kind: 'limited', maxAge: data.maxAge, showUnrated: data.showUnrated }, retry }
}

/** Everybody's limits; `null` from a hub that has no such thing. An administrator's call. */
export function useAgeLimits(): UseQueryResult<MediaAgeLimits | null> {
  const client = useCapClient()
  return useQuery({
    queryKey: LIMITS_KEY,
    queryFn: async () => {
      const raw = await askLibrary(client, 'listAgeLimits', {})
      if (raw === null) return null
      const limits = parseAgeLimits(raw)
      if (limits === null) throw new Error('unreadable answer to listAgeLimits')
      return limits
    },
  })
}

export type SaveAgeLimit = (userId: string, patch: AgePatch) => Promise<void>

/** Writes one person's limit and shows the row the hub answers with. Rejects when it is refused. */
export function useSaveAgeLimit(): SaveAgeLimit {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const { mutateAsync } = useMutation({
    mutationFn: async (input: {
      readonly userId: string
      readonly patch: AgePatch
    }): Promise<PersonAge> => {
      const saved = parsePersonAge(
        await client.mutate(MEDIA_CAP, 'setAgeLimit', { userId: input.userId, ...input.patch }),
      )
      if (saved === null) throw new Error('unreadable answer to setAgeLimit')
      return saved
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<MediaAgeLimits | null>(LIMITS_KEY, (held) =>
        held === undefined || held === null
          ? held
          : {
              ...held,
              people: held.people.map((row) => (row.userId === saved.userId ? saved : row)),
            },
      )
    },
    // The limit may be the administrator's own, and then every list of theirs is another one. Also
    // after a refusal: what is stored is read again instead of assumed.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: MEDIA_KEY })
    },
  })
  return useCallback(
    async (userId, patch) => {
      await mutateAsync({ userId, patch })
    },
    [mutateAsync],
  )
}
