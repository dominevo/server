/**
 * use-found-tvs — the TVs on the network that are not devices yet, for an administrator's "Play on"
 * sheet. Opening the sheet starts a search on the hub, which is read until it is over and no longer
 * once the sheet closes; `add` makes a device of one. Nothing is asked while `enabled` is false: the
 * three methods are for administrators, and the hub refuses anybody else.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import {
  ADD_UNANSWERED,
  type AddFoundTvAnswer,
  foundNote,
  type FoundNote,
  type FoundTv,
  type FoundTvAdd,
  type FoundTvAdds,
  newerSearch,
  parseAddFoundTv,
  parseTvSearch,
  type SearchPhase,
  type TvSearch,
  unansweredAdds,
} from './media-found-tvs.js'
import type { CastTarget } from './media-cast.js'
import { CAST_KEY } from './use-media-cast.js'

export const TV_SEARCH_CAP = 'deviceManager'
/** Every method this surface calls; the spec checks each against the capability the hub serves. */
export const TV_SEARCH_METHODS = ['startTvSearch', 'getTvSearch', 'addFoundTv'] as const

/** A running search is re-read this often. */
export const TV_SEARCH_POLL_MS = 1_500
const SEARCH_DEADLINE_MS = 12_000
/** The hub asks the TV and writes a device: slower than a read. */
export const ADD_DEADLINE_MS = 45_000
/** Past this, an added TV the hub does not list is said to be late instead of busy. */
export const ADDED_WAIT_MS = 30_000

const SEARCH_KEY = ['plugin', 'media', 'found-tvs'] as const
const NO_ADDS: FoundTvAdds = new Map()

/** A write has no deadline of its own in the kit's client: one never answered would hang for ever. */
async function within<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), ms)
  })
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
  }
}

export interface FoundTvs {
  /** What the last search that finished found; `null` = no answer to show. */
  readonly found: readonly FoundTv[] | null
  /** What there is to say about the search; `null` also while nothing is asked. */
  readonly note: FoundNote | null
  /** The add-ons that could not search, by name. */
  readonly notSearched: readonly string[]
  /** The add-ons not asked because they are switched off, by name; of a search that is over. */
  readonly switchedOff: readonly string[]
  readonly adds: FoundTvAdds
  readonly searchAgain: () => void
  /** Adds one TV; `onAdded` hears of the device while the sheet is still open. */
  readonly add: (tv: FoundTv, onAdded: (deviceId: number) => void) => void
}

export function useFoundTvs(enabled: boolean): FoundTvs {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const [phase, setPhase] = useState<SearchPhase>('starting')
  const [adds, setAdds] = useState<FoundTvAdds>(NO_ADDS)
  /** The opening of the sheet an answer belongs to; `null` = closed. */
  const opening = useRef<symbol | null>(null)
  const starting = useRef(false)
  /** The TVs whose add is on its way: a second tap comes before anything is drawn again. */
  const inFlight = useRef(new Set<string>())
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())

  const start = useCallback(async (): Promise<void> => {
    const mine = opening.current
    if (mine === null || starting.current) return
    starting.current = true
    setPhase('starting')
    const answer = await within(
      client.mutate(TV_SEARCH_CAP, 'startTvSearch', {}),
      SEARCH_DEADLINE_MS,
    ).then(parseTvSearch, () => null)
    // a read of the search before, still on its way, must not land on this one
    if (answer !== null) await queryClient.cancelQueries({ queryKey: SEARCH_KEY })
    if (opening.current !== mine) return
    starting.current = false
    if (answer !== null) queryClient.setQueryData(SEARCH_KEY, answer)
    setPhase(answer === null ? 'refused' : 'started')
  }, [client, queryClient])

  useEffect(() => {
    if (!enabled) return undefined
    const pending = timers.current
    const adding = inFlight.current
    opening.current = Symbol('opening')
    void start()
    return () => {
      // closed: nothing of this opening is shown, or waited for, at the next one
      opening.current = null
      starting.current = false
      adding.clear()
      for (const timer of pending) clearTimeout(timer)
      pending.clear()
      queryClient.removeQueries({ queryKey: SEARCH_KEY })
      setPhase('starting')
      setAdds(NO_ADDS)
    }
  }, [enabled, start, queryClient])

  const search = useQuery({
    queryKey: SEARCH_KEY,
    enabled: enabled && phase === 'started',
    // the start answers with the search as it stands: the first read comes a moment later
    staleTime: TV_SEARCH_POLL_MS,
    refetchInterval: (query) =>
      query.state.data?.state === 'searching' ? TV_SEARCH_POLL_MS : false,
    queryFn: async () => {
      const read = parseTvSearch(
        await client.query(TV_SEARCH_CAP, 'getTvSearch', {}, { deadlineMs: SEARCH_DEADLINE_MS }),
      )
      return newerSearch(queryClient.getQueryData<TvSearch | null>(SEARCH_KEY) ?? null, read)
    },
  })

  const put = (add: FoundTvAdd): void => setAdds((prev) => new Map(prev).set(add.tv.id, add))
  const add = (tv: FoundTv, onAdded: (deviceId: number) => void): void => {
    const mine = opening.current
    if (mine === null || inFlight.current.has(tv.id)) return
    inFlight.current.add(tv.id)
    put({ tv, step: 'adding' })
    void within(client.mutate(TV_SEARCH_CAP, 'addFoundTv', { id: tv.id }), ADD_DEADLINE_MS)
      .then(parseAddFoundTv, (): AddFoundTvAnswer => ADD_UNANSWERED)
      .then((answer) => {
        // also when it failed or the sheet closed: without an answer it may have been added
        void queryClient.invalidateQueries({ queryKey: [...CAST_KEY, 'targets'] })
        if (opening.current !== mine) return
        if (!answer.ok) {
          inFlight.current.delete(tv.id)
          put({ tv, step: 'failed', reason: answer.reason })
          return
        }
        const { deviceId } = answer
        put({ tv, step: 'added', deviceId })
        const timer = setTimeout(() => {
          timers.current.delete(timer)
          put({ tv, step: 'late', deviceId })
        }, ADDED_WAIT_MS)
        timers.current.add(timer)
        onAdded(deviceId)
      })
  }

  const data = enabled ? (search.data ?? null) : null
  const note = enabled ? foundNote({ phase, readFailed: search.isError, search: data }) : null
  return {
    found: data?.found ?? null,
    note,
    notSearched: data?.notSearched ?? [],
    switchedOff: note === 'searching' || note === 'unknown' ? [] : (data?.switchedOff ?? []),
    adds,
    searchAgain: () => {
      // a reason belongs to the finds it was said of
      setAdds((prev) => new Map([...prev].filter(([, one]) => one.step !== 'failed')))
      void start()
    },
    add,
  }
}

/**
 * An add without an answer may have worked. The hub no longer offers a TV that is a device, so it is
 * asked again when such an add is given up, and each time the known TVs change after that: a TV that
 * was added after all loses its "Not added" row.
 */
export function useUnansweredAddCheck(adds: FoundTvAdds, known: readonly CastTarget[]): void {
  const queryClient = useQueryClient()
  const unanswered = unansweredAdds(adds).join(' ')
  const devices = known.map((target) => target.deviceId).join(' ')
  useEffect(() => {
    if (unanswered !== '') void queryClient.invalidateQueries({ queryKey: SEARCH_KEY })
  }, [unanswered, devices, queryClient])
}
