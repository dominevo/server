/** What a widget of a page is called, which devices a page asks of the hub, and the order it is read in. */
import {
  type CoreWidgetId,
  CoreWidgetIdSchema,
  type DashboardBreakpoint,
  type DashboardPage,
  type DashboardWidget,
  dashboardChipsOf,
  secondDeviceOf,
} from '@dominevo/types/client'
import { layoutFor } from './derive'
import { readingOrder } from './layout'

export type WidgetDeviceCount = 'one' | 'many' | 'none'

/** How many devices each core widget is of. */
export const CORE_WIDGET_DEVICES: Readonly<Record<CoreWidgetId, WidgetDeviceCount>> = {
  'device-tile': 'one',
  camera: 'one',
  'sensor-chart': 'one',
  battery: 'one',
  energy: 'one',
  'scene-button': 'one',
  'media-player': 'one',
  'device-card': 'one',
  'camera-events': 'many',
  'auto-list': 'none',
  'computed-value': 'none',
  agenda: 'none',
  weather: 'none',
  room: 'none',
  'room-lights': 'none',
  people: 'none',
  clock: 'none',
  note: 'none',
  attention: 'none',
  system: 'none',
}

/** `null` for a widget of an addon, and for a core widget from a newer hub. */
export function coreDevicesOf(widget: DashboardWidget): WidgetDeviceCount | null {
  if (widget.source !== 'core') return null
  const id = CoreWidgetIdSchema.safeParse(widget.widgetId)
  return id.success ? CORE_WIDGET_DEVICES[id.data] : null
}

export function textSetting(widget: DashboardWidget, key: string): string | undefined {
  const value = widget.config[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** The texts of a setting that is a list; anything else in it is passed over. */
export function listSetting(widget: DashboardWidget, key: string): readonly string[] {
  const value = widget.config[key]
  return Array.isArray(value) ? value.filter((one) => typeof one === 'string') : []
}

/** What the app around the dashboards knows of the names. */
export interface WidgetNameSources {
  readonly addonName: (widgetId: string) => string | undefined
  /** The name a widget makes of what it is set to. */
  readonly autoName: (widget: DashboardWidget) => string | undefined
  /** The name of a kind of core widget. */
  readonly kindName: (widgetId: string) => string
  readonly deviceName: (deviceId: number) => string | undefined
  readonly unknown: string
  readonly device: string
}

/** What a widget is called: its title, else its device, else its own name when it is not of one. */
export function widgetNameOf(widget: DashboardWidget, sources: WidgetNameSources): string {
  const title = textSetting(widget, 'title')
  if (title !== undefined) return title
  if (widget.source === 'addon') return sources.addonName(widget.widgetId) ?? sources.unknown
  const auto = sources.autoName(widget)
  if (auto !== undefined) return auto
  const devices = coreDevicesOf(widget)
  if (devices !== null && devices !== 'one') return sources.kindName(widget.widgetId)
  const [device] = widget.devices
  return (device === undefined ? undefined : sources.deviceName(device)) ?? sources.device
}

/** A core widget from a newer hub is not drawn, and asks nothing. */
function devicesOfWidget(widget: DashboardWidget): readonly number[] {
  if (widget.source !== 'addon' && coreDevicesOf(widget) === null) return []
  const second = secondDeviceOf(widget)
  return second === undefined ? widget.devices : [...widget.devices, second]
}

/** The devices the hub is asked about: those of the widgets and of the chips. */
export const devicesOf = (page: DashboardPage): readonly number[] => [
  ...page.sections.flatMap((section) => section.widgets).flatMap(devicesOfWidget),
  ...dashboardChipsOf(page).flatMap((chip) => chip.devices),
]

/**
 * The widgets of a page as `breakpoint` places them: section by section, then within each. What the
 * layout does not place keeps the order of the document and comes last.
 */
export function orderedWidgets(
  page: DashboardPage,
  breakpoint: DashboardBreakpoint,
): readonly DashboardWidget[] {
  const { layout } = layoutFor(page, breakpoint)
  const sections = [...layout.sections].sort(readingOrder)
  const sectionRank = rankOf(sections.map(({ id }) => id))
  const widgetRank = rankOf(
    sections.flatMap((section) => [...section.widgets].sort(readingOrder).map(({ id }) => id)),
  )
  return [...page.sections]
    .sort((a, b) => sectionRank(a.id) - sectionRank(b.id))
    .flatMap((section) => [...section.widgets].sort((a, b) => widgetRank(a.id) - widgetRank(b.id)))
}

/** Where an id stands in `ids`; after all of them when it is not there. */
function rankOf(ids: readonly string[]): (id: string) => number {
  const rank = new Map(ids.map((id, i): readonly [string, number] => [id, i]))
  return (id) => rank.get(id) ?? ids.length
}
