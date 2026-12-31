/**
 * The second value of a small device tile (planning#1696): another device the tile only reads, a
 * power meter beside a plug. Its own field, so that `devices` keeps saying what the widget commands.
 *
 * Stored as it came: what this version cannot read is kept on save and read as absent.
 */
import { z } from 'zod'
import { isCell } from './dashboard-common.js'

const SecondSchema = z.object({ device: z.number() }).loose()

/** The device the field names, whatever the widget is: what removal and limits walk. */
export function secondFieldOf(widget: { readonly second?: unknown }): number | undefined {
  const parsed = SecondSchema.safeParse(widget.second)
  return parsed.success && isCell(parsed.data.device, 0) ? parsed.data.device : undefined
}

/** The device a widget reads for its second value: only a core device tile draws one. */
export function secondDeviceOf(widget: {
  readonly source: string
  readonly widgetId: string
  readonly second?: unknown
}): number | undefined {
  return widget.source === 'core' && widget.widgetId === 'device-tile'
    ? secondFieldOf(widget)
    : undefined
}
