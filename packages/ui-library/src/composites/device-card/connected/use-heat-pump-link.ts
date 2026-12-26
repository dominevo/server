/**
 * The heat pump device an energy system is linked to (D1076), read through
 * `core-blocks.getCapLinks`, and what the card takes from it: the device's
 * `heat-pump-status` slice and the day's counters from ITS history. The two
 * meters are never mixed (D224): a linked system reads only the linked device.
 */
import type { DeviceHistoryQueryManyItem, DeviceHistoryQueryResult } from '@dominevo/types'
import { useMemo } from 'react'
import { useTrpcClient } from '../../../contexts/system-context'
import { useCoreBlocksGetCapLinks } from '../../../generated/system-hooks'
import { useCapabilityPresence } from '../../../hooks/use-capability-presence'
import { useDeviceProxy, useDeviceStateSlice } from '../../../hooks/use-device-proxy'
import {
  readItemId,
  useDeviceSeriesList,
  useHistoryReads,
} from '../../device-history/use-device-history'
import { dayTotalsOf, type EnergyDayWindow } from './energy-day'
import { type LinkedHeatPump, linkedHeatPumpOf } from './energy-model'

/** The energy-system link the heat pump fills (`energy-system.cap.ts`, `customize.links`). */
export const ENERGY_HEAT_PUMP_LINK = {
  cap: 'energy-system',
  linkId: 'heat-pump',
} as const

/**
 * `pending` until the read answered with a loaded engine; `none` when no link holds (or the read was
 * refused: the system's own branch then stands); `linked` with the source device.
 */
export type HeatPumpLink =
  | { readonly status: 'pending' }
  | { readonly status: 'none' }
  | { readonly status: 'linked'; readonly sourceDeviceId: number }

export function useHeatPumpLink(deviceId: number): HeatPumpLink {
  const read = useCoreBlocksGetCapLinks({ deviceId })
  return useMemo((): HeatPumpLink => {
    // The engine not loaded yet is unknown, not absent (D315): stay pending.
    if (read.status === 'pending' || read.data?.status === 'not-loaded')
      return { status: 'pending' }
    if (read.status === 'error' || read.data === undefined || read.data.status !== 'ok') {
      return { status: 'none' }
    }
    const link = read.data.links.find(
      (row) => row.cap === ENERGY_HEAT_PUMP_LINK.cap && row.linkId === ENERGY_HEAT_PUMP_LINK.linkId,
    )
    return link?.state === 'linked' && link.source.deviceId !== null
      ? { status: 'linked', sourceDeviceId: link.source.deviceId }
      : { status: 'none' }
  }, [read.status, read.data])
}

const PREFIX = 'cap:heat-pump-status.'
const THERMAL = `${PREFIX}energy.thermalKwh`
const ELECTRICAL = `${PREFIX}energy.electricalKwh`
/** Read with the counters: it tells a pump that stood still from one that died. */
const POWER = `${PREFIX}power.electricalW`

/**
 * The linked device's heat pump over `window`: the live slice and the day's two
 * counters. Null while there is no linked device; each unread part is null.
 */
export function useLinkedHeatPump(
  sourceDeviceId: number | null,
  window: EnergyDayWindow,
): LinkedHeatPump | null {
  const client = useTrpcClient()
  const dev = useDeviceProxy(client, sourceDeviceId)
  const status = useDeviceStateSlice(
    dev?.heatPumpStatus === undefined ? undefined : dev.state.heatPumpStatus,
  )
  const presence = useCapabilityPresence('device-history')
  const { list } = useDeviceSeriesList(sourceDeviceId)
  const items = useMemo<readonly DeviceHistoryQueryManyItem[]>(
    () =>
      sourceDeviceId === null || list.status !== 'ok'
        ? []
        : [THERMAL, ELECTRICAL, POWER]
            .filter((key) => list.data.some((info) => info.key === key && info.scope === ''))
            .map((key) => ({ deviceId: sourceDeviceId, key })),
    [sourceDeviceId, list],
  )
  const reads = useHistoryReads(items, window, false, presence === 'present' && items.length > 0)
  return useMemo((): LinkedHeatPump | null => {
    if (sourceDeviceId === null) return null
    const read = (key: string): DeviceHistoryQueryResult | undefined => {
      if (reads.status !== 'ok') return undefined
      const entry = reads.data.current.get(readItemId({ deviceId: sourceDeviceId, key }))
      return entry?.ok === true ? entry.result : undefined
    }
    const totals = dayTotalsOf(
      {
        powerField: POWER,
        counterFields: [THERMAL, ELECTRICAL],
        read,
        now: status && {
          [POWER]: status.power.electricalW,
          [THERMAL]: status.energy.thermalKwh,
          [ELECTRICAL]: status.energy.electricalKwh,
        },
        readAt: status?.lastFetchedAt ?? 0,
      },
      window,
      Math.min(Date.now(), window.to),
    )
    return linkedHeatPumpOf(status, {
      thermalKwh: totals.get(THERMAL) ?? null,
      electricalKwh: totals.get(ELECTRICAL) ?? null,
    })
  }, [sourceDeviceId, status, reads, window.from, window.to])
}
