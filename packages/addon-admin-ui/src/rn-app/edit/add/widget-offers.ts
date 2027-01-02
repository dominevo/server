/**
 * The widgets of no device the phone adds: the ones it draws today and that need nothing asked first.
 * A widget of a room, a list by rule and a computed value need settings the phone does not edit yet.
 */
import type { PlainWidgetId } from '../../../dashboards/model/widget-start'

export type OfferedWidgetId = PlainWidgetId | 'weather'

/** In the order they are shown. */
const WIDGET_OFFERS: readonly OfferedWidgetId[] = [
  'clock',
  'weather',
  'agenda',
  'people',
  'attention',
  'system',
]

/** What the hub gives to administrators only: another person would add a tile that says no. */
const ADMIN_ONLY: ReadonlySet<OfferedWidgetId> = new Set<OfferedWidgetId>(['system'])

export const widgetOffersFor = (isAdmin: boolean): readonly OfferedWidgetId[] =>
  WIDGET_OFFERS.filter((id) => isAdmin || !ADMIN_ONLY.has(id))
