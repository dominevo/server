/**
 * The sizes a widget may have while it is arranged, by its style and what its device is: the rule of
 * the web editor, worked out from the tile the page already read. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget, PageLayout } from '@dominevo/types/client'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { cardScaleOf } from '../../dashboards/model/card-scales'
import type { GridSize } from '../../dashboards/model/layout'
import type { StyleScale } from '../../dashboards/model/size-scale'
import {
  type DrawnStyle,
  drawnStyleOf,
  ownSubjectOf,
  scaleOf,
  sizesOfStyle,
} from '../../dashboards/model/style-sizes'
import { styleSubjectOf } from '../../dashboards/model/style-subject'

const NOT_KNOWN: readonly GridSize[] = []

/**
 * `undefined`: any size, the widget has no style. None: not known yet, so it keeps the size it has.
 * How many modes an alarm has is not read here: its sizes are the ones its style has for any device.
 */
export function sizesOfWidget(
  widget: DashboardWidget,
  read: TileRead,
): readonly GridSize[] | undefined {
  const style = drawnStyleOf(widget)
  if (style === null) return undefined
  if (ownSubjectOf(widget) !== null) return sizesOfStyle(widget)
  if (read.status === 'pending') return NOT_KNOWN
  // The device is gone, or was not read: the sizes its style has for one or another.
  if (read.status !== 'ok') return sizesOfStyle(widget)
  if (style === 'full') return cardScaleOf(read.tile).sizes
  return scaleOf(styleSubjectOf(read.tile), style, null)?.sizes ?? sizesOfStyle(widget)
}

/**
 * The sizes of a style for a widget, `tile` being that of its device; `null` while they cannot be told.
 * As `sizesOfWidget`, an alarm has the sizes of its style for any device.
 */
export function scaleOfTile(
  widget: DashboardWidget,
  tile: DeviceTile | null,
  style: DrawnStyle,
): StyleScale | null {
  const own = ownSubjectOf(widget)
  if (own !== null) return scaleOf(own, style, null)
  if (tile === null) return null
  return style === 'full' ? cardScaleOf(tile) : scaleOf(styleSubjectOf(tile), style, null)
}

/** The size a widget has in a layout; `undefined` for one that is not in it. */
export function sizeIn(layout: PageLayout, widgetId: string): GridSize | undefined {
  const item = layout.sections.flatMap(({ widgets }) => widgets).find(({ id }) => id === widgetId)
  return item && { w: item.w, h: item.h }
}
