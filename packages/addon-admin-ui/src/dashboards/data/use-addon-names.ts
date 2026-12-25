/** What each addon is called, in the reader's language: the hub lists its widgets by id alone. */
import { useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

/** They change only when an addon is installed or updated. */
const STALE_MS = 5 * 60_000

const NONE: ReadonlyMap<string, string> = new Map()

/** `null` until the hub answers; without the names of an addon its id is what is left. */
export function useAddonNames(): ReadonlyMap<string, string> | null {
  const client = useTrpcClient()
  const { data, isError } = useQuery({
    queryKey: ['dashboards', 'addon-names'],
    queryFn: () => client.addons.list.query(),
    networkMode: 'always',
    staleTime: STALE_MS,
  })
  return useMemo(() => {
    if (!data) return isError ? NONE : null
    return new Map(data.map(({ manifest: { id, name } }) => [id, name ?? id]))
  }, [data, isError])
}
