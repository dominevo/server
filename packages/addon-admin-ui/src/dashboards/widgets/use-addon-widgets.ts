/** The widgets addons bring, as the hub lists them. */
import type { DashboardWidget } from '@dominevo/types/client'
import {
  useOptionalWidgetRegistry,
  type WidgetMetadataEntry,
  type WidgetRegistry,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import type { PageTiles } from '../data/page-tiles'
import { textSetting } from './widget-props'

/** The version of what a dashboard gives a widget of an addon; a widget may ask for a newer one. */
export const DASHBOARD_HOST_API = 1

/** What the page can do with a widget of an addon. */
export type AddonWidgetRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  /** The hub answered: it is not installed, or it is not made for a dashboard. */
  | { readonly status: 'not-here' }
  | { readonly status: 'newer'; readonly entry: WidgetMetadataEntry; readonly hostApi: number }
  | { readonly status: 'ok'; readonly entry: WidgetMetadataEntry }

export function readAddonWidget(
  registry: WidgetRegistry | null,
  widgetId: string,
): AddonWidgetRead {
  const entry = registry?.metadata(widgetId)
  if (!entry) {
    const listState = registry?.listState ?? 'answered'
    return { status: listState === 'answered' ? 'not-here' : listState }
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

/** What a widget is called: its title, else its own name for one of an addon, else its device. */
export function useWidgetLabel(
  tiles: Pick<PageTiles, 'tileOf'>,
): (widget: DashboardWidget) => string {
  const { t } = useTranslation()
  const registry = useOptionalWidgetRegistry()
  return (widget) => {
    const title = textSetting(widget, 'title')
    if (title !== undefined) return title
    if (widget.source === 'addon') {
      return registry?.metadata(widget.widgetId)?.label ?? t('dashboards.widget.unknown')
    }
    const [device] = widget.devices
    const read = device === undefined ? undefined : tiles.tileOf(device)
    return read?.status === 'ok' ? read.tile.name : t('dashboards.tile.device')
  }
}
