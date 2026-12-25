import { type WidgetMetadata, WidgetMetadataSchema } from '@dominevo/types'

/** Told once per widget left out: which one, and what is wrong with it. */
export type UnreadableWidget = (stableId: string, problem: string) => void

/**
 * The widgets the public listing can carry. Its output is validated as ONE list, so a single
 * declaration that breaks the contract would fail the call, and with it every widget of every addon.
 */
export function readableWidgets(
  widgets: readonly WidgetMetadata[],
  onUnreadable: UnreadableWidget,
): readonly WidgetMetadata[] {
  return widgets.filter((widget) => {
    const read = WidgetMetadataSchema.safeParse(widget)
    if (read.success) return true
    const problem = read.error.issues
      .map(({ path, message }) => `${path.join('.')}: ${message}`)
      .join('; ')
    onUnreadable(String(widget.stableId), problem)
    return false
  })
}
