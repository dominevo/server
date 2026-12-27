/**
 * The heat pump device an energy system is linked to (D1076), read through
 * `core-blocks.getCapLinks`, and what the card takes from it: the device's
 * `heat-pump-status` slice and the day's counters from ITS history. The two
 * meters are never mixed (D224): a linked system reads only the linked device.
 */
import { counterDayTotal, type DeviceHistoryQueryManyItem } from '@dominevo/types'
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
import type { EnergyDayWindow } from './energy-day'
import {
  type HeatPumpLink,
  heatPumpLinkOf,
  type LinkedHeatPump,
  linkedHeatPumpOf,
} from './energy-model'

export function useHeatPumpLink(deviceId: number): HeatPumpLink {
  const read = useCoreBlocksGetCapLinks({ deviceId })
  return useMemo(
    (): HeatPumpLink =>
      read.status === 'pending'
        ? { status: 'pending' }
        : heatPumpLinkOf(read.status === 'error' ? undefined : read.data),
    [read.status, read.data],
  )
}

const PREFIX = 'cap:heat-pump-status.'
const THERMAL = `${PREFIX}energy.thermalKwh`
const ELECTRICAL = `${PREFIX}energy.electricalKwh`

/**
 * The linked device's heat pump over `window`: the live slice and the day's two
 * counters. Null while there is no linked device; each unread part is null. A counter silent for more
 * than a day is unknown: its electrical power and energy may each come from another device the operator
 * picked (`heat-pump-status` Customize), so nothing here is known to be the same meter.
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
        : [THERMAL, ELECTRICAL]
            .filter((key) => list.data.some((info) => info.key === key && info.scope === ''))
            .map((key) => ({ deviceId: sourceDeviceId, key })),
    [sourceDeviceId, list],
  )
  const reads = useHistoryReads(items, window, false, presence === 'present' && items.length > 0)
  return useMemo((): LinkedHeatPump | null => {
    if (sourceDeviceId === null) return null
    const total = (key: string): number | null => {
      if (reads.status !== 'ok') return null
      const entry = reads.data.current.get(readItemId({ deviceId: sourceDeviceId, key }))
      return entry === undefined || !entry.ok ? null : counterDayTotal(entry.result, window.from)
    }
    return linkedHeatPumpOf(status, {
      thermalKwh: total(THERMAL),
      electricalKwh: total(ELECTRICAL),
    })
  }, [sourceDeviceId, status, reads, window.from])
}
