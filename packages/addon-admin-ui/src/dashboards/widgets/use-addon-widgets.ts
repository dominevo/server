/** The widgets addons bring, as the hub lists them. */
import type { DashboardPage, DashboardWidget } from '@dominevo/types/client'
import {
  useOptionalWidgetRegistry,
  type WidgetMetadataEntry,
  type WidgetRegistry,
} from '@dominevo/ui-library'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { type PageTiles } from '../data/page-tiles'
import { SAFETY_READ_MS } from '../data/safety-read'
import { coreWidgetOf } from './registry'
import { autoName } from './rule-texts'
import { textSetting } from './widget-props'

/** The version of what a dashboard gives a widget of an addon; a widget may ask for a newer one. */
export const DASHBOARD_HOST_API = 1

/** What the page can do with a widget of an addon. */
export type AddonWidgetRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  /** The list has nothing of its addon, which may be gone or still starting. */
  | { readonly status: 'missing' }
  /** Its addon is up and has no such widget. */
  | { readonly status: 'gone' }
  /** It is not made for a dashboard. */
  | { readonly status: 'not-here' }
  | { readonly status: 'newer'; readonly entry: WidgetMetadataEntry; readonly hostApi: number }
  | { readonly status: 'ok'; readonly entry: WidgetMetadataEntry }

/** `<addonId>/<stableId>` */
export const addonOf = (widgetId: string): string => widgetId.split('/', 1)[0] ?? widgetId

export function readAddonWidget(
  registry: WidgetRegistry | null,
  widgetId: string,
): AddonWidgetRead {
  const entry = registry?.metadata(widgetId)
  if (!entry) {
    if (!registry) return { status: 'not-here' }
    if (registry.listState !== 'answered') return { status: registry.listState }
    const addonId = addonOf(widgetId)
    const addonAnswered = registry.listAll().some((one) => one.addonId === addonId)
    return { status: addonAnswered ? 'gone' : 'missing' }
  }
  const { hostApi = 1, integrationContext } = entry.requires
  // A dashboard belongs to no integration, and is not the sign-in page.
  if (!entry.hosts.includes('dashboard') || integrationContext || entry.preAuth === true) {
    return { status: 'not-here' }
  }
  return hostApi > DASHBOARD_HOST_API
    ? { status: 'newer', entry, hostApi }
    : { status: 'ok', entry }
}

/**
 * The list holds only the addons that are up: while a widget of the page is missing from it, it is
 * read again. A hidden page asks nothing.
 */
export function useAddonWidgetsReread(page: DashboardPage): void {
  const registry = useOptionalWidgetRegistry()
  const missing =
    registry !== null &&
    page.sections.some(({ widgets }) =>
      widgets.some((one) => one.source === 'addon' && !registry.metadata(one.widgetId)),
    )
  const latest = useRef(registry)
  latest.current = registry
  useEffect(() => {
    if (!missing) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') latest.current?.reload()
    }, SAFETY_READ_MS)
    return () => clearInterval(timer)
  }, [missing])
}

/** What a widget is called: its title, else its device, else its own name when it is not of one. */
export function useWidgetLabel(
  tiles: Pick<PageTiles, 'tileOf'>,
): (widget: DashboardWidget) => string {
  const { t, i18n } = useTranslation()
  const registry = useOptionalWidgetRegistry()
  return (widget) => {
    const title = textSetting(widget, 'title')
    if (title !== undefined) return title
    if (widget.source === 'addon') {
      return registry?.metadata(widget.widgetId)?.label ?? t('dashboards.widget.unknown')
    }
    const auto = autoName(widget, { t, language: i18n.language })
    if (auto !== undefined) return auto
    const core = coreWidgetOf(widget)
    if (core && core.devices !== 'one') return t(`dashboards.widget.${widget.widgetId}`)
    const [device] = widget.devices
    const read = device === undefined ? undefined : tiles.tileOf(device)
    return read?.status === 'ok' ? read.tile.name : t('dashboards.tile.device')
  }
}
