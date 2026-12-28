/**
 * The dashboard the pictures are taken from: a page for each widget, with every variant on it once.
 * Pure, and used on both sides: by the page in the browser and by the run that takes the pictures.
 */
import {
  type GridSize,
  placeNew,
} from '../../../packages/addon-admin-ui/src/dashboards/model/layout.js'
import type {
  DashboardContent,
  DashboardPage,
  DashboardWidget,
  GridItem,
} from '../../../packages/types/src/schemas/dashboard.js'
import type { DashboardEntry } from './dashboard-entries.js'
import { sampleOf } from './dashboard-samples.js'

const COLUMNS = 12

export interface PlacedEntry {
  readonly entry: DashboardEntry
  /** `data-widget-id` on the page. */
  readonly widgetId: string
}

export interface CataloguePage {
  readonly pageId: string
  readonly widget: string
  readonly placed: readonly PlacedEntry[]
}

const numbered = (prefix: string, at: number): string => `${prefix}${String(at).padStart(5, '0')}`

export function cataloguePages(entries: readonly DashboardEntry[]): readonly CataloguePage[] {
  const placed = entries.map((entry, at) => ({ entry, widgetId: numbered('cat', at) }))
  const widgets = [...new Set(entries.map(({ variant }) => variant.widget))]
  return widgets.map((widget, at) => ({
    pageId: numbered('page', at),
    widget,
    placed: placed.filter(({ entry }) => entry.variant.widget === widget),
  }))
}

function sizeOf(size: string): GridSize {
  const [w = 1, h = 1] = size.split('x').map(Number)
  return { w, h }
}

function widgetOf({ entry, widgetId }: PlacedEntry): DashboardWidget {
  const { variant } = entry
  const sample = sampleOf(variant)
  if (sample === null) {
    throw new Error(`"${entry.entry.id}" has no sample in catalogue/dashboard-samples.ts`)
  }
  const { style } = variant
  return {
    id: widgetId,
    source: 'core',
    widgetId: variant.widget,
    devices: [...sample.devices],
    config: sample.config ?? {},
    ...(style !== null && { look: { style } }),
  }
}

function pageOf({ pageId, widget, placed }: CataloguePage, at: number): DashboardPage {
  const items = placed.reduce<readonly GridItem[]>(
    (all, { entry, widgetId }) => [
      ...all,
      { id: widgetId, ...placeNew(all, sizeOf(entry.variant.size), COLUMNS) },
    ],
    [],
  )
  const id = numbered('sect', at)
  return {
    id: pageId,
    title: widget,
    icon: 'house',
    sections: [{ id, title: widget, widgets: placed.map(widgetOf) }],
    layouts: { desktop: { sections: [{ id, x: 0, y: 0, w: COLUMNS, widgets: [...items] }] } },
  }
}

export const catalogueHome = (entries: readonly DashboardEntry[]): DashboardContent => ({
  title: 'Catalogue',
  icon: 'house',
  pages: cataloguePages(entries).map(pageOf),
})
