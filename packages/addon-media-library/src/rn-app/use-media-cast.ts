/**
 * use-media-cast — the data hooks of "Play on a TV" over the hub's `media-cast` capability
 * (router key `mediaCast`). The hub runs the playback: the app only starts it, shows where it is
 * and sends play / pause / seek / stop. A hub without the service answers null, which is "absent";
 * a read that failed is "unknown" and never an empty list.
 */
import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import {
  activeSession,
  parseCastSession,
  parseCastSessions,
  parseCastStart,
  parseCastStop,
  parseCastTargets,
  type CastSession,
  type CastStart,
  type CastTarget,
} from './media-cast.js'

export const CAST_CAP = 'mediaCast'
/** Every method this surface calls; the spec checks each against the capability the hub serves. */
export const CAST_METHODS = ['listTargets', 'start', 'get', 'list', 'control', 'stop'] as const
export const CAST_KEY = ['plugin', 'media', 'cast'] as const

/** The TV list is re-read this often while its sheet is open. */
const TARGETS_REFRESH_MS = 5_000
/** A running playback is re-read this often; with none, the list is checked now and then. */
const SESSION_REFRESH_MS = 2_000
const SESSIONS_ACTIVE_REFRESH_MS = 3_000
const SESSIONS_IDLE_REFRESH_MS = 30_000
const CAST_DEADLINE_MS = 12_000

/** The TVs this hub can play on. `data === null`: the hub has no such service. */
export function useCastTargets(watching: boolean): UseQueryResult<readonly CastTarget[] | null> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...CAST_KEY, 'targets'],
    staleTime: 0,
    refetchInterval: watching ? TARGETS_REFRESH_MS : false,
    queryFn: async () =>
      parseCastTargets(
        await client.query(CAST_CAP, 'listTargets', {}, { deadlineMs: CAST_DEADLINE_MS }),
      ),
  })
}

/** This person's playbacks on TVs. `data === null`: the hub has no such service. */
export function useCastSessions(): UseQueryResult<readonly CastSession[] | null> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...CAST_KEY, 'sessions'],
    staleTime: 0,
    refetchInterval: (query) =>
      activeSession(query.state.data) === null
        ? SESSIONS_IDLE_REFRESH_MS
        : SESSIONS_ACTIVE_REFRESH_MS,
    queryFn: async () =>
      parseCastSessions(await client.query(CAST_CAP, 'list', {}, { deadlineMs: CAST_DEADLINE_MS })),
  })
}

/** The playback now on a TV, or `null` (none, not known yet, or no such service). */
export function useActiveCast(): CastSession | null {
  return activeSession(useCastSessions().data)
}

/** One playback, followed while it runs. `data === null`: the hub no longer knows it. */
export function useCastSession(sessionId: string): UseQueryResult<CastSession | null> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...CAST_KEY, 'session', sessionId],
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.state === 'ended' ? false : SESSION_REFRESH_MS),
    queryFn: async () =>
      parseCastSession(
        await client.query(CAST_CAP, 'get', { sessionId }, { deadlineMs: CAST_DEADLINE_MS }),
      ),
  })
}

/** What `start` is asked. */
export interface CastStartInput {
  readonly itemId: string
  readonly deviceId: number
  readonly positionMs: number
  /** Replace what the TV is playing. */
  readonly takeOver?: boolean
}

export type CastControl = 'play' | 'pause' | 'seek'

export interface CastActions {
  readonly start: (input: CastStartInput) => Promise<CastStart>
  readonly control: (
    sessionId: string,
    action: CastControl,
    positionMs?: number,
  ) => Promise<boolean>
  /** Stops the TV; resolves with where it was, or `null` when the hub did not say. */
  readonly stop: (sessionId: string) => Promise<number | null>
  readonly starting: boolean
}

/** One-shot commands to a TV: each acts at once, there is nothing to save. */
export function useCastActions(): CastActions {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: CAST_KEY })
  }
  const start = useMutation({
    mutationFn: async (input: CastStartInput): Promise<CastStart> =>
      parseCastStart(await client.mutate(CAST_CAP, 'start', { ...input })),
    onSettled: refresh,
  })
  const control = useMutation({
    mutationFn: async (input: {
      readonly sessionId: string
      readonly action: CastControl
      readonly positionMs?: number
    }): Promise<boolean> => {
      const raw = await client.mutate(CAST_CAP, 'control', { ...input })
      return typeof raw === 'object' && raw !== null && 'ok' in raw && raw.ok === true
    },
    onSettled: refresh,
  })
  const stop = useMutation({
    mutationFn: async (sessionId: string): Promise<number | null> =>
      parseCastStop(await client.mutate(CAST_CAP, 'stop', { sessionId })),
    onSettled: refresh,
  })
  return useMemo(
    () => ({
      start: (input) => start.mutateAsync(input),
      control: (sessionId, action, positionMs) =>
        control.mutateAsync(
          positionMs === undefined ? { sessionId, action } : { sessionId, action, positionMs },
        ),
      stop: (sessionId) => stop.mutateAsync(sessionId),
      starting: start.isPending,
    }),
    [start, control, stop],
  )
}
