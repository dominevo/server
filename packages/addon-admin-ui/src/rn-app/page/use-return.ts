/**
 * Coming back: after the hub was away, or the app was not looked at, what changed told nobody. It is
 * read again, and what was read before is old until that read lands.
 */
import { useKitFrameActive } from '@dominevo/viewer-kit'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { readAgain } from '../../dashboards/data/use-dashboards'
import { useKitHubConnection } from '../kit-parts'
import { PERSON } from '../native-host'

/** The prefix of the keys of the data layer's `usePageTiles`. */
const TILES = ['dashboards', PERSON, 'tiles']
const BESIDE = ['auto-widgets', 'status', 'household', 'places', 'detail'].map((part) => [
  'dashboards',
  PERSON,
  part,
])

interface Return {
  readonly current: boolean
  readonly since: number | null
}

/** When the app last came back; `null` while it never had to. */
export function useReturn(): number | null {
  const live = useKitHubConnection().status === 'connected'
  const seen = useKitFrameActive()
  const queries = useQueryClient()
  const current = live && seen
  const [back, setBack] = useState<Return>({ current, since: null })
  // Told during the draw: no frame shows the values from before as fresh.
  if (back.current !== current) {
    setBack({ current, since: current ? Date.now() : back.since })
  }
  useEffect(() => {
    if (back.since === null) return
    readAgain(queries, PERSON)
    // The tiles and what is polled beside them too: a page looked at again after a while reads at
    // its next interval otherwise.
    for (const queryKey of [TILES, ...BESIDE]) void queries.invalidateQueries({ queryKey })
  }, [back.since, queries])
  return back.since
}

/** Whether a tile on screen is from a read older than the last return. */
export function useReadBefore(since: number | null): boolean {
  const cache = useQueryClient().getQueryCache()
  const subscribe = useCallback((changed: () => void) => cache.subscribe(changed), [cache])
  return useSyncExternalStore(
    subscribe,
    () =>
      since !== null &&
      cache
        .findAll({ queryKey: TILES })
        .some(
          (read) =>
            read.getObserversCount() > 0 && !read.isDisabled() && read.state.dataUpdatedAt < since,
        ),
  )
}
