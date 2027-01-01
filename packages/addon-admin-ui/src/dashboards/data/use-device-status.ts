/**
 * What a device reports for one capability, for what no tile and no detail carries: `getStatus`,
 * which the hub answers to whoever may see the device. Read again when the device changes.
 */
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useDashboardHost, useHostSeen } from './host'
import { useLiveRead } from './live-read'
import { NOT_READY_RETRY } from './read-errors'
import { SAFETY_READ_MS } from './safety-read'
import { type WidgetRead, widgetReadOf } from './widget-read'

interface Parser<T> {
  readonly parse: (value: unknown) => T
}

export interface DeviceStatusOptions<T> {
  readonly cap: string
  readonly deviceId: number
  /** The answer of the hub has no type: `schema` gives it one. */
  readonly read: (input: { readonly deviceId: number }) => Promise<unknown>
  readonly schema: Parser<T>
  readonly enabled?: boolean
}

/** Whoever asks the same of a device shares one answer. */
export const deviceStatusKey = (
  callerId: string | undefined,
  cap: string,
  deviceId: number,
): readonly unknown[] => ['dashboards', callerId, 'status', cap, deviceId]

/** `null` = the hub answered, and the device has reported nothing. */
export function useDeviceStatus<T>(options: DeviceStatusOptions<T>): WidgetRead<T | null> {
  const { cap, deviceId, read, schema, enabled = true } = options
  const callerId = useDashboardHost().personId
  const seen = useHostSeen()
  const queryKey = useMemo(
    () => deviceStatusKey(callerId, cap, deviceId),
    [callerId, cap, deviceId],
  )
  const query = useQuery({
    queryKey,
    enabled,
    networkMode: 'always',
    refetchInterval: seen ? SAFETY_READ_MS : false,
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
    queryFn: async (): Promise<T | null> => {
      const value = await read({ deviceId })
      return value === null ? null : schema.parse(value)
    },
  })
  const devices = useMemo(() => new Set(enabled ? [deviceId] : []), [enabled, deviceId])
  useLiveRead({ queryKey, read: query, devices })
  return widgetReadOf(query)
}
