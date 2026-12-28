/**
 * What the device of a widget is, for the styles it can have. Pure.
 *
 * Its kind says it, and what the hub offers on its tile only refines it. What it offers comes and goes:
 * a lock that is moving, an appliance that has finished and a device that is away offer nothing, and
 * none of them is another device for it.
 */
import type { DeviceTile, TileKind } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import type { DrawnStyle, StyleSubject } from '../../model/style-sizes'
import { formOf } from '../large/large-form'
import { isSilent } from '../room/room-tiles'

/** Every kind: a new one does not compile without its place here. */
const OF_KIND: Readonly<Record<TileKind, StyleSubject>> = {
  light: 'light',
  fan: 'fan',
  cover: 'cover',
  climate: 'climate',
  'water-heater': 'climate',
  lock: 'lock',
  alarm: 'alarm',
  media: 'player',
  action: 'scene',
  switch: 'buttons',
  heater: 'buttons',
  siren: 'buttons',
  valve: 'buttons',
  vacuum: 'buttons',
  mower: 'buttons',
  humidifier: 'buttons',
  appliance: 'buttons',
  'pet-feeder': 'buttons',
  'pet-fountain': 'buttons',
  group: 'buttons',
  'sensor-measurement': 'reading',
  // Nothing the hub can be asked for on their tile.
  'sensor-binary': 'other',
  camera: 'other',
  vehicle: 'other',
  energy: 'other',
  weather: 'other',
  presence: 'other',
  'heat-pump': 'other',
  gateway: 'other',
  workload: 'other',
  update: 'other',
  notifier: 'other',
  'event-emitter': 'other',
  image: 'other',
  control: 'other',
  generic: 'other',
}

/** What is left of it for a person who may only look, where that is more than its state. */
const LOOKED_AT: Readonly<Partial<Record<StyleSubject, StyleSubject>>> = {
  climate: 'reading',
  player: 'playing',
}

/** What it is, whatever it is doing now. */
export function styleSubjectOf(tile: DeviceTile): StyleSubject {
  const own = OF_KIND[tile.kind]
  if (own === 'reading') return tile.role === 'battery' ? 'battery' : own
  if (own === 'other' || own === 'scene' || isSilent(tile)) return own
  // This person may only look at it: it has commands, and none of them is for them.
  if (tile.primaryGated) return LOOKED_AT[own] ?? 'other'
  switch (formOf(tile)) {
    // It has buttons and nothing to set.
    case 'buttons':
      if (own === 'light') return 'lamp'
      return own === 'fan' || own === 'cover' ? 'buttons' : own
    // A valve that opens by degrees.
    case 'position':
      return 'cover'
    default:
      return own
  }
}

/** What a widget is of. Some are of one side of their device, whatever else that is. */
export function widgetSubjectOf({ widgetId }: DashboardWidget, tile: DeviceTile): StyleSubject {
  if (widgetId === 'battery' || widgetId === 'camera') return widgetId
  return widgetId === 'sensor-chart' ? 'reading' : styleSubjectOf(tile)
}

/** The two widgets a camera can be, by its style, and what only one of them can be set to. */
const OF_CAMERA: Readonly<Record<string, readonly string[]>> = {
  camera: ['fit'],
  'device-tile': ['line'],
}
const isOfCamera = ({ widgetId }: DashboardWidget, { kind }: DeviceTile): boolean =>
  kind === 'camera' && widgetId in OF_CAMERA

/** As another widget, with every setting that one has too. */
export function becoming(widget: DashboardWidget, widgetId: string): DashboardWidget {
  if (widgetId === widget.widgetId) return widget
  const left = OF_CAMERA[widget.widgetId] ?? []
  const config = Object.fromEntries(
    Object.entries(widget.config).filter(([key]) => !left.includes(key)),
  )
  return { ...widget, widgetId, config }
}

/**
 * The widget a device is in a style. The picture of a camera is a widget of its own: that is what opens
 * it to the people a dashboard is shared with. Without a picture it is a tile, which does not.
 */
export function widgetInStyle(
  widget: DashboardWidget,
  tile: DeviceTile,
  style: DrawnStyle,
): DashboardWidget {
  const widgetId = !isOfCamera(widget, tile)
    ? widget.widgetId
    : style === 'image'
      ? 'camera'
      : 'device-tile'
  return { ...becoming(widget, widgetId), look: { ...widget.look, style } }
}

/** What a style is chosen for: of a camera there is also the picture, whichever widget it is now. */
export const chosenSubjectOf = (widget: DashboardWidget, tile: DeviceTile): StyleSubject =>
  isOfCamera(widget, tile) ? 'camera' : widgetSubjectOf(widget, tile)

/** The form its controls can be drawn in now, or `null` while it offers none. */
export function drawnSubjectOf(tile: DeviceTile): StyleSubject | null {
  const subject = styleSubjectOf(tile)
  if (subject === 'scene' || subject === 'alarm') return subject
  const form = formOf(tile)
  if (form === null) return null
  return form === 'buttons' && subject !== 'lock' && subject !== 'lamp' ? 'buttons' : subject
}
