/**
 * The battery levels of the chips of a page, in one read of at most one call: a tile does not carry
 * them. Read again when a device changes, and every 30 s.
 */
import { useCapClient, useKitFrameActive } from '@dominevo/viewer-kit'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useLiveRead } from '../../dashboards/data/live-read'
import { SAFETY_READ_MS } from '../../dashboards/data/safety-read'
import { createValueReads } from '../hub-reads'
import { useKitHubConnection } from '../kit-parts'
import { PERSON } from '../native-host'

export type BatteryRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  /** `null`: the hub has no number for this device now. */
  | { readonly status: 'ok'; readonly percent: number | null }

export interface BatteryValues {
  readonly of: (deviceId: number) => BatteryRead
  readonly stale: boolean
}

export function useBatteryValues(deviceIds: readonly number[]): BatteryValues {
  const client = useCapClient()
  const reads = useMemo(() => createValueReads(client), [client])
  const link = useKitHubConnection().status
  const seen = useKitFrameActive()
  const idsKey = [...new Set(deviceIds)].sort((a, b) => a - b).join(',')
  const ids = useMemo(() => (idsKey === '' ? [] : idsKey.split(',').map(Number)), [idsKey])
  const queryKey = useMemo(() => ['dashboards', PERSON, 'batteries', idsKey], [idsKey])
  const enabled = ids.length > 0
  const read = useQuery({
    queryKey,
    enabled,
    networkMode: 'always',
    refetchInterval: seen ? SAFETY_READ_MS : false,
    queryFn: async () => {
      const items = ids.map((deviceId) => ({ deviceId, cap: 'battery', path: 'level' }))
      const answer = await reads.query({ items })
      return new Map(
        ids.map((id, i): readonly [number, number | null] => {
          const value = answer.items[i]?.value
          return [id, typeof value === 'number' ? value : null]
        }),
      )
    },
  })
  const shown = useMemo(() => new Set(ids), [ids])
  useLiveRead({ queryKey, read, devices: shown, enabled })
  const { data, isError } = read
  return useMemo<BatteryValues>(
    () => ({
      of: (deviceId) => {
        const percent = data?.get(deviceId)
        if (percent !== undefined) return { status: 'ok', percent }
        return { status: isError ? 'failed' : 'pending' }
      },
      stale: data !== undefined && (isError || link !== 'connected'),
    }),
    [data, isError, link],
  )
}
