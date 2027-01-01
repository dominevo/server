/**
 * How a device is put on a page when nothing was chosen for it yet: the style it starts in and the
 * size that style starts at. The one rule of the web dialog and of the phone's list. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import type { GridSize } from './layout'
import { newId } from './new-id'
import { refitSize, type StyleScale } from './size-scale'
import {
  type DrawnStyle,
  firstOf,
  offeredStyles,
  type StyleOffer,
  type StyleSubject,
} from './style-sizes'
import { chosenSubjectOf, widgetInStyle } from './style-subject'

/** The room held while nothing is known of the device: what most of them start at. */
export const HELD_SIZE: GridSize = { w: 2, h: 3 }

export interface DeviceStart {
  readonly subject: StyleSubject
  /** The styles this person can choose for it. */
  readonly styles: readonly DrawnStyle[]
  readonly style: DrawnStyle
  /** The widget in that style: the picture of a camera is a widget of its own. */
  readonly widget: DashboardWidget
}

/** `picked` stays where the device has it: a style chosen for one device holds for the next. */
export function deviceStartOf(
  widget: DashboardWidget,
  tile: DeviceTile,
  offer: StyleOffer,
  picked: DrawnStyle | null = null,
): DeviceStart {
  const subject = chosenSubjectOf(widget, tile)
  const styles = offeredStyles(subject, offer)
  const style = styles.find((one) => one === picked) ?? firstOf(subject, styles)
  return { subject, styles, style, widget: widgetInStyle(widget, tile, style) }
}

/** The size a style starts at where the page has `columns`; `null` = its sizes are not known yet. */
export const startSizeOf = (scale: StyleScale | null, columns: number): GridSize =>
  scale ? refitSize(scale.sizes, scale.start, columns) : HELD_SIZE

/** A device as the catalogue adds it: one widget, whatever it can do, before any style. */
export const deviceWidgetOf = (deviceId: number): DashboardWidget => ({
  id: newId(),
  source: 'core',
  widgetId: 'device-tile',
  devices: [deviceId],
  config: {},
})
