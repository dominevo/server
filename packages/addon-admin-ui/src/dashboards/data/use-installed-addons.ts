/** The addons the hub has, started or not, named in the reader's language. */
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useDashboardHost } from './host'
import { SAFETY_READ_MS } from './safety-read'

/** They change only when an addon is installed or updated. */
const STALE_MS = 5 * 60_000

/** `unknown`: the hub did not say, which is not a stop. */
export type AddonState = 'starting' | 'running' | 'stopped' | 'unknown'

export interface InstalledAddon {
  readonly id: string
  readonly name: string
  readonly state: AddonState
}

function stateOf(said: string | undefined): AddonState {
  if (said === 'starting' || said === 'running') return said
  return said === undefined || said === 'unknown' ? 'unknown' : 'stopped'
}

export interface InstalledAddons {
  readonly status: 'pending' | 'failed' | 'answered'
  /** Empty until the hub answers. */
  readonly addons: readonly InstalledAddon[]
  /** When it last answered (epoch ms); 0 before. */
  readonly readAt: number
  readonly reload: () => void
}

/** `watch`: read now and again, for who waits for one of them. */
export function useInstalledAddons({ watch = false } = {}): InstalledAddons {
  const client = useDashboardHost().useHub()
  const { data, isError, dataUpdatedAt, refetch } = useQuery({
    queryKey: ['dashboards', 'addons'],
    queryFn: () => client.addons.list.query(),
    networkMode: 'always',
    staleTime: STALE_MS,
    refetchInterval: watch && SAFETY_READ_MS,
  })
  return useMemo(
    () => ({
      status: data ? 'answered' : isError ? 'failed' : 'pending',
      addons: (data ?? []).map(({ manifest: { id, name }, process }) => ({
        id,
        name: name ?? id,
        state: stateOf(process?.state),
      })),
      readAt: dataUpdatedAt,
      reload: () => void refetch(),
    }),
    [data, isError, dataUpdatedAt, refetch],
  )
}
