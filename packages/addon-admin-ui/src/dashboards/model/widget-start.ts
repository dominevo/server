/**
 * The widgets of no device that are added as they are, with nothing asked first, and the size each
 * starts at. One list for the web catalogue's registry and for the phone's. Pure.
 */
import type { CoreWidgetId, DashboardWidget } from '@dominevo/types/client'
import type { GridSize } from './layout'
import { newId } from './new-id'
import { ownSubjectOf, scaleOf, startStyleOf } from './style-sizes'

/** The ones without a style: their size is their own. */
export const PLAIN_START = {
  agenda: { w: 4, h: 3 },
  people: { w: 4, h: 1 },
  clock: { w: 4, h: 1 },
  attention: { w: 2, h: 2 },
  system: { w: 4, h: 2 },
} as const satisfies Partial<Record<CoreWidgetId, GridSize>>

export type PlainWidgetId = keyof typeof PLAIN_START

const isPlain = (id: string): id is PlainWidgetId => id in PLAIN_START

/** A widget of the catalogue as it is added, in the style it starts with. */
export function startWidgetOf(
  widgetId: CoreWidgetId,
  config: DashboardWidget['config'] = {},
): DashboardWidget {
  const widget: DashboardWidget = { id: newId(), source: 'core', widgetId, devices: [], config }
  const style = startStyleOf(widget)
  return style === null ? widget : { ...widget, look: { style } }
}

/** The size it starts at; `null` for one whose size only its device or its settings can say. */
export function startSizeOfWidget(widget: DashboardWidget): GridSize | null {
  if (widget.source !== 'core') return null
  if (isPlain(widget.widgetId)) return PLAIN_START[widget.widgetId]
  const own = ownSubjectOf(widget)
  const style = startStyleOf(widget)
  return own === null || style === null ? null : (scaleOf(own, style, null)?.start ?? null)
}
