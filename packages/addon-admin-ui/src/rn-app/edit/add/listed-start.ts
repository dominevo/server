/**
 * How a device is listed and added on the phone: a camera as its picture, any other as its plain
 * tile where it has one, and no wider than half the page, so that a list of a house is read two
 * abreast. Its commands and its day are styles chosen afterwards, on the tile. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import {
  type DeviceStart,
  deviceStartOf,
  startSizeOf,
} from '../../../dashboards/model/device-start'
import type { GridSize } from '../../../dashboards/model/layout'
import { refitSize, type StyleScale } from '../../../dashboards/model/size-scale'
import type { StyleOffer } from '../../../dashboards/model/style-sizes'

/** Half a phone page. */
const LISTED_WIDTH = 2

export function listedStartOf(
  widget: DashboardWidget,
  tile: DeviceTile,
  offer: StyleOffer,
): DeviceStart {
  const start = deviceStartOf(widget, tile, offer)
  if (tile.kind === 'camera' || start.style === 'simple' || !start.styles.includes('simple')) {
    return start
  }
  return deviceStartOf(widget, tile, offer, 'simple')
}

/** The size it is listed and added at: the one its style starts at, narrowed to half the page. */
export function listedSizeOf(scale: StyleScale | null, columns: number): GridSize {
  const start = startSizeOf(scale, columns)
  if (!scale || start.w <= LISTED_WIDTH) return start
  return refitSize(scale.sizes, { w: LISTED_WIDTH, h: start.h }, Math.min(columns, LISTED_WIDTH))
}
