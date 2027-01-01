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
  | ({ readonly status: 'ok' } & BatteryLevel)

export interface BatteryLevel {
  /** `null`: the hub has no number for this device now. */
  readonly percent: number | null
  /** What the cell does, where the device says so; a device that says nothing is not "idle". */
  readonly charge: 'charging' | 'full' | null
  /** It only says low or normal: the number stands for one of the two and is not drawn. */
  readonly binary: boolean
}

/** What is asked of each device, in this order; a chip draws the level alone. */
const LEVEL = ['level'] as const
const WHOLE = ['level', 'chargeState', 'binary'] as const

const chargeOf = (value: unknown): BatteryLevel['charge'] =>
  value === 'charging' || value === 'full' ? value : null

export interface BatteryValues {
  readonly of: (deviceId: number) => BatteryRead
  readonly stale: boolean
}

export function useBatteryValues(deviceIds: readonly number[], whole = false): BatteryValues {
  const paths = whole ? WHOLE : LEVEL
  const client = useCapClient()
  const reads = useMemo(() => createValueReads(client), [client])
  const link = useKitHubConnection().status
  const seen = useKitFrameActive()
  const idsKey = [...new Set(deviceIds)].sort((a, b) => a - b).join(',')
  const ids = useMemo(() => (idsKey === '' ? [] : idsKey.split(',').map(Number)), [idsKey])
  const queryKey = useMemo(
    () => ['dashboards', PERSON, 'batteries', idsKey, whole],
    [idsKey, whole],
  )
  const enabled = ids.length > 0
  const read = useQuery({
    queryKey,
    enabled,
    networkMode: 'always',
    refetchInterval: seen ? SAFETY_READ_MS : false,
    queryFn: async () => {
      const items = ids.flatMap((deviceId) =>
        paths.map((path) => ({ deviceId, cap: 'battery', path })),
      )
      const answer = await reads.query({ items })
      return new Map(
        ids.map((id, i): readonly [number, BatteryLevel] => {
          const [level, charge, binary] = WHOLE.map((_path, at) =>
            at < paths.length ? answer.items[i * paths.length + at]?.value : null,
          )
          return [
            id,
            {
              percent: typeof level === 'number' ? level : null,
              charge: chargeOf(charge),
              binary: binary === true,
            },
          ]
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
        const level = data?.get(deviceId)
        if (level !== undefined) return { status: 'ok', ...level }
        return { status: isError ? 'failed' : 'pending' }
      },
      stale: data !== undefined && (isError || link !== 'connected'),
    }),
    [data, isError, link],
  )
}
