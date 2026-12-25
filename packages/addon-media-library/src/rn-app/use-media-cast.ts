/**
 * use-media-cast — the data hooks of "Play on a TV" over the hub's `media-cast` capability
 * (router key `mediaCast`). The hub runs the playback: the app only starts it, shows where it is
 * and sends play / pause / seek / stop. A hub without the service answers null, which is "absent";
 * a read that failed is "unknown" and never an empty list.
 */
import { useMemo } from 'react'
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import {
  activeSession,
  parseUserId,
  parseCastSession,
  parseCastSessions,
  parseCastStart,
  parseCastStop,
  parseCastTargets,
  type CastSession,
  type CastStart,
  type CastTarget,
} from './media-cast.js'
import { castEnded, castLost, castStarted, castStopped } from './media-progress-cache.js'
import { progressKey } from './use-media.js'

export const CAST_CAP = 'mediaCast'
/** Every method this surface calls; the spec checks each against the capability the hub serves. */
export const CAST_METHODS = ['listTargets', 'start', 'get', 'list', 'control', 'stop'] as const
export const CAST_KEY = ['plugin', 'media', 'cast'] as const

/** The TV list is re-read this often while its sheet is open. */
export const TARGETS_REFRESH_MS = 5_000
/** And this often while a TV just added has not been read by the hub. */
export const TARGETS_AWAITED_REFRESH_MS = 1_500
/** A running playback is re-read this often; with none, the list is checked now and then. */
export const SESSION_REFRESH_MS = 2_000
export const SESSIONS_ACTIVE_REFRESH_MS = 3_000
export const SESSIONS_IDLE_REFRESH_MS = 30_000
const CAST_DEADLINE_MS = 12_000

const NONE_AWAITED: readonly number[] = []

/** The TV list is re-read only while its sheet is open, quicker while an added TV is awaited. */
export function targetsRefreshMs(
  watching: boolean,
  data: readonly CastTarget[] | null | undefined = undefined,
  awaited: readonly number[] = NONE_AWAITED,
): number | false {
  if (!watching) return false
  const settled = (deviceId: number): boolean =>
    data?.some((target) => target.deviceId === deviceId && !target.awaitingFirstReading) === true
  return awaited.every(settled) ? TARGETS_REFRESH_MS : TARGETS_AWAITED_REFRESH_MS
}

/**
 * The TVs this hub can play on. `data === null`: the hub has no such service. `awaited`: the devices
 * just added, whose first reading is waited for.
 */
export function useCastTargets(
  watching: boolean,
  awaited: readonly number[] = NONE_AWAITED,
): UseQueryResult<readonly CastTarget[] | null> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...CAST_KEY, 'targets'],
    staleTime: 0,
    refetchInterval: (query) => targetsRefreshMs(watching, query.state.data, awaited),
    queryFn: async () =>
      parseCastTargets(
        await client.query(CAST_CAP, 'listTargets', {}, { deadlineMs: CAST_DEADLINE_MS }),
      ),
  })
}

/**
 * Who is signed in, asked of the hub once; `null` until it answers (and when it does not say). The
 * hub lists an administrator everyone's playbacks: this is what tells mine apart.
 */
export function useMyUserId(): string | null {
  const client = useCapClient()
  const me = useQuery({
    queryKey: [...CAST_KEY, 'me'],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () => parseUserId(await client.query('auth', 'me')),
  })
  return me.data ?? null
}

/** What the list of playbacks is re-read on. */
export interface SessionsRefreshInput {
  /** The page showing it is the one in front. */
  readonly watching: boolean
  /** `undefined`: not answered yet; `null`: the hub has no such service. */
  readonly data: readonly CastSession[] | null | undefined
  readonly userId: string | null
}

/**
 * How often the list of playbacks is re-read: quickly while one of mine runs, now and then with
 * none, and not at all under another page or once the hub answered that it has no such service.
 */
export function sessionsRefreshMs(input: SessionsRefreshInput): number | false {
  if (!input.watching || input.data === null) return false
  return activeSession(input.data, input.userId) === null
    ? SESSIONS_IDLE_REFRESH_MS
    : SESSIONS_ACTIVE_REFRESH_MS
}

/**
 * How often one playback is re-read: while it runs, and until the first answer. An ended one, and
 * one the hub no longer knows (`null`), are final.
 */
export function sessionRefreshMs(data: CastSession | null | undefined): number | false {
  if (data === null || data?.state === 'ended') return false
  return SESSION_REFRESH_MS
}

/**
 * The playbacks on TVs the hub lists for this person (an administrator: everyone's).
 * `data === null`: the hub has no such service. `watching` is false under another page.
 */
export function useCastSessions(watching = true): UseQueryResult<readonly CastSession[] | null> {
  const client = useCapClient()
  const userId = useMyUserId()
  return useQuery({
    queryKey: [...CAST_KEY, 'sessions'],
    // not watching: nothing is asked; what another screen already learned is still shown
    enabled: watching,
    staleTime: 0,
    refetchInterval: (query) => sessionsRefreshMs({ watching, data: query.state.data, userId }),
    queryFn: async () =>
      parseCastSessions(await client.query(CAST_CAP, 'list', {}, { deadlineMs: CAST_DEADLINE_MS })),
  })
}

/** THIS person's playback now on a TV, or `null` (none, not known yet, or no such service). */
export function useActiveCast(watching = true): CastSession | null {
  const userId = useMyUserId()
  return activeSession(useCastSessions(watching).data, userId)
}

const sessionKey = (sessionId: string) => [...CAST_KEY, 'session', sessionId] as const

/**
 * The hub answered that it does not know a playback. Heard again, or after "ended", it changes
 * nothing. What it played is known from its last answer, or from the list of playbacks.
 */
function sessionLost(client: QueryClient, sessionId: string): void {
  const last = client.getQueryData<CastSession | null>(sessionKey(sessionId))
  if (last === null || last?.state === 'ended') return
  const listed = client.getQueryData<readonly CastSession[] | null>([...CAST_KEY, 'sessions'])
  const session = last ?? listed?.find((one) => one.sessionId === sessionId)
  castLost(client, progressKey, session?.itemId ?? null)
}

/** One playback, followed while it runs. `data === null`: the hub no longer knows it. */
export function useCastSession(sessionId: string): UseQueryResult<CastSession | null> {
  const client = useCapClient()
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: sessionKey(sessionId),
    staleTime: 0,
    refetchInterval: (query) => sessionRefreshMs(query.state.data),
    queryFn: async () => {
      const session = parseCastSession(
        await client.query(CAST_CAP, 'get', { sessionId }, { deadlineMs: CAST_DEADLINE_MS }),
      )
      if (session === null) sessionLost(queryClient, sessionId)
      else if (session.state === 'ended') castEnded(queryClient, progressKey, session.itemId)
      return session
    },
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

/** What `control` is asked; `positionMs` only for a seek. */
export interface CastControlInput {
  readonly sessionId: string
  readonly action: CastControl
  readonly positionMs?: number
}

/** What `stop` needs of a session. */
export type CastStopInput = Pick<CastSession, 'sessionId' | 'itemId'>

export interface CastActions {
  readonly start: (input: CastStartInput) => Promise<CastStart>
  readonly control: (
    sessionId: string,
    action: CastControl,
    positionMs?: number,
  ) => Promise<boolean>
  /** Stops the TV; resolves with where it was, or `null` when the hub did not say. */
  readonly stop: (session: CastStopInput) => Promise<number | null>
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
    onSuccess: (answer, input) => {
      if (answer.ok) castStarted(queryClient, progressKey, input.itemId)
    },
    onSettled: refresh,
  })
  const control = useMutation({
    mutationFn: async (input: CastControlInput): Promise<boolean> => {
      const raw = await client.mutate(CAST_CAP, 'control', { ...input })
      return typeof raw === 'object' && raw !== null && 'ok' in raw && raw.ok === true
    },
    onSettled: refresh,
  })
  const stop = useMutation({
    mutationFn: async ({ sessionId }: CastStopInput): Promise<number | null> =>
      parseCastStop(await client.mutate(CAST_CAP, 'stop', { sessionId })),
    onSuccess: (_, { itemId }) => castStopped(queryClient, progressKey, itemId),
    onSettled: refresh,
  })
  return useMemo(
    () => ({
      start: (input) => start.mutateAsync(input),
      control: (sessionId, action, positionMs) =>
        control.mutateAsync(
          positionMs === undefined ? { sessionId, action } : { sessionId, action, positionMs },
        ),
      stop: (session) => stop.mutateAsync(session),
      starting: start.isPending,
    }),
    [start, control, stop],
  )
}
