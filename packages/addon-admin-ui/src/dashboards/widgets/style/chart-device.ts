/** Whose history a chart is of. Pure. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { drawnDevice } from '../../detail/use-device-detail'

/** A tile is of what it draws, the main child of a container; the older chart is of the device itself. */
export function chartDeviceOf(
  { widgetId, devices: [deviceId] }: DashboardWidget,
  tile: DeviceTile | null,
): number | undefined {
  return widgetId === 'sensor-chart' || tile === null || deviceId === undefined
    ? deviceId
    : drawnDevice(tile, deviceId)
}
