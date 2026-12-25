/** Which devices to offer for a widget an addon says is for some kinds only. */
import { DeviceType } from '@dominevo/types'
import type { WidgetMetadataEntry } from '@dominevo/ui-library'

const KNOWN: ReadonlySet<string> = new Set(Object.values(DeviceType))

/** Said once for each widget: a page asks at every render. */
const said = new Set<string>()

/**
 * The kinds this page knows, of those the widget names; undefined = every kind, also when it knows
 * none of them. A name it does not know may come from a newer version.
 */
export function deviceKindsOf({
  widgetId,
  requires,
}: Pick<WidgetMetadataEntry, 'widgetId' | 'requires'>): readonly string[] | undefined {
  const { deviceTypes = [] } = requires
  const known = deviceTypes.filter((type) => KNOWN.has(type))
  if (known.length < deviceTypes.length && !said.has(widgetId)) {
    said.add(widgetId)
    const unknown = deviceTypes.filter((type) => !KNOWN.has(type))
    console.debug(
      `[dashboards] ${widgetId}: unknown kinds of device ignored: ${unknown.join(', ')}`,
    )
  }
  return known.length > 0 ? known : undefined
}
