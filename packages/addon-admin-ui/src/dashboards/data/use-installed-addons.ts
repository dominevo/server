/** The addons the hub has, started or not, named in the reader's language. */
import { useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { SAFETY_READ_MS } from './page-tiles'

/** They change only when an addon is installed or updated. */
const STALE_MS = 5 * 60_000

export interface InstalledAddon {
  readonly id: string
  readonly name: string
}

export interface InstalledAddons {
  readonly status: 'pending' | 'failed' | 'answered'
  /** Empty until the hub answers. */
  readonly addons: readonly InstalledAddon[]
  readonly reload: () => void
}

/** `watch`: read now and again, for who waits for one of them. */
export function useInstalledAddons({ watch = false } = {}): InstalledAddons {
  const client = useTrpcClient()
  const { data, isError, refetch } = useQuery({
    queryKey: ['dashboards', 'addons'],
    queryFn: () => client.addons.list.query(),
    networkMode: 'always',
    staleTime: STALE_MS,
    refetchInterval: watch && SAFETY_READ_MS,
  })
  return useMemo(
    () => ({
      status: data ? 'answered' : isError ? 'failed' : 'pending',
      addons: (data ?? []).map(({ manifest: { id, name } }) => ({ id, name: name ?? id })),
      reload: () => void refetch(),
    }),
    [data, isError, refetch],
  )
}
