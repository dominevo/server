/**
 * The names of the devices that can be added, for the search: read once when the person starts
 * typing, in as few calls as the hub takes, and kept while the sheet is used. The previews are not
 * drawn from here: they are read with the page of results on screen.
 */
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useDashboardHost } from '../../../dashboards/data/host'
import { NOT_READY_RETRY } from '../../../dashboards/data/read-errors'
import { STRUCTURE_READ_MS } from '../../../dashboards/data/rooms'
import { PERSON } from '../../native-host'

/** The most devices one `getTiles` takes. */
const PER_CALL = 64

export type NamesRead =
  | { readonly status: 'idle' | 'pending' | 'failed' }
  | { readonly status: 'ok'; readonly nameOf: (id: number) => string | undefined }

export interface CandidateNames {
  readonly read: NamesRead
  readonly reload: () => void
}

export function useCandidateNames(ids: readonly number[], wanted: boolean): CandidateNames {
  const { useHub, language: locale } = useDashboardHost()
  const client = useHub()
  const key = ids.join(',')
  const enabled = wanted && ids.length > 0
  const { data, isError, refetch } = useQuery({
    queryKey: ['dashboards', PERSON, 'add-names', locale, key],
    enabled,
    networkMode: 'always',
    staleTime: STRUCTURE_READ_MS,
    ...NOT_READY_RETRY,
    queryFn: async (): Promise<ReadonlyMap<number, string>> => {
      const calls = Array.from({ length: Math.ceil(ids.length / PER_CALL) }, (_, i) =>
        ids.slice(i * PER_CALL, (i + 1) * PER_CALL),
      )
      const answers = await Promise.all(
        calls.map((call) => client.deviceTiles.getTiles.query({ deviceIds: [...call], locale })),
      )
      return new Map(
        answers.flatMap((answer, i) =>
          (answer.unchanged ? [] : answer.tiles).flatMap((tile, at) => {
            const id = calls[i]?.[at]
            return tile && id !== undefined ? [[id, tile.name] as const] : []
          }),
        ),
      )
    },
  })
  return useMemo(() => {
    const reload = (): void => void refetch()
    if (!enabled)
      return { read: { status: ids.length === 0 ? 'ok' : 'idle', nameOf: () => undefined }, reload }
    if (data) return { read: { status: 'ok', nameOf: (id: number) => data.get(id) }, reload }
    return { read: { status: isError ? 'failed' : 'pending' }, reload }
  }, [enabled, data, isError, refetch, ids.length])
}
