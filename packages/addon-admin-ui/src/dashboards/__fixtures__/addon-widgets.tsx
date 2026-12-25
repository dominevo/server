/** Widgets of an addon as the hub lists them, and a registry that knows them. */
import type { DashboardWidget } from '@dominevo/types/client'
import type { WidgetMetadataEntry, WidgetRegistry } from '@dominevo/ui-library'
import type { PageTiles, TileRead } from '../data/page-tiles'
import { widget } from './documents'

export const addonWidget = (
  id: string,
  devices: number[] = [],
  config: DashboardWidget['config'] = {},
): DashboardWidget => ({ ...widget(id, 'demo/clock', devices, config), source: 'addon' })

export const listed = (over: Partial<WidgetMetadataEntry> = {}): WidgetMetadataEntry => ({
  widgetId: 'demo/clock',
  addonId: 'demo',
  stableId: 'clock',
  tab: 'dashboard',
  label: 'Clock',
  kind: 'remote',
  remote: { remoteName: 'demo_widgets', exposedModule: './widgets', componentKey: 'clock' },
  bundleUrl: '/api/addon-widgets/demo/remoteEntry.js', // hub-path-ok: as the hub lists it; the registry mounts it
  hosts: ['dashboard'],
  requires: { deviceContext: false, integrationContext: false },
  defaultSize: 'md',
  allowedSizes: ['md'],
  defaultColumns: 6,
  defaultRows: 1,
  ...over,
})

export const registryOf = (
  entries: readonly WidgetMetadataEntry[],
  listState: WidgetRegistry['listState'] = 'answered',
): WidgetRegistry => ({
  listState,
  reload: () => undefined,
  resolve: () => undefined,
  metadata: (widgetId) => entries.find((one) => one.widgetId === widgetId),
  listAll: () => entries,
  entryUrlFor: () => undefined,
})

/** A page where every device reads the same. */
export const tilesOf = (read: TileRead, reload = (): void => undefined): PageTiles => ({
  tileOf: () => read,
  stale: false,
  connected: true,
  reload,
  replace: () => undefined,
  settle: () => undefined,
})
