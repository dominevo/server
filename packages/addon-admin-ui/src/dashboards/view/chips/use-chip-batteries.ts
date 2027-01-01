/**
 * The battery levels of the chips of a page, in one read of one call: a tile does not carry them.
 * Read again when a device changes, and on the clock of the safety read.
 */
import { useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useLiveRead } from '../../data/live-read'
import { SAFETY_READ_MS } from '../../data/safety-read'
import type { BatteryRead } from '../../model/chip-face'

export interface ChipBatteries {
  readonly of: (deviceId: number) => BatteryRead
  readonly stale: boolean
}

export function useChipBatteries(callerId: string, deviceIds: readonly number[]): ChipBatteries {
  const client = useTrpcClient()
  const idsKey = [...new Set(deviceIds)].sort((a, b) => a - b).join(',')
  const ids = useMemo(() => (idsKey === '' ? [] : idsKey.split(',').map(Number)), [idsKey])
  const queryKey = useMemo(
    () => ['dashboards', callerId, 'chip-batteries', idsKey],
    [callerId, idsKey],
  )
  const enabled = ids.length > 0
  const read = useQuery({
    queryKey,
    enabled,
    networkMode: 'always',
    refetchInterval: SAFETY_READ_MS,
    queryFn: async () => {
      const items = ids.map((deviceId) => ({ deviceId, cap: 'battery', path: 'level' }))
      const answer = await client.deviceTiles.readValues.query({ items })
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
  return useMemo<ChipBatteries>(
    () => ({
      of: (deviceId) => {
        const percent = data?.get(deviceId)
        if (percent !== undefined) return { status: 'ok', percent }
        return { status: isError ? 'failed' : 'pending' }
      },
      stale: data !== undefined && isError,
    }),
    [data, isError],
  )
}
