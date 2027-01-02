/**
 * What can be done with the chosen tile, in the order of the bar. Style, Name and When each have their
 * place here, as a sheet or on the page itself; one that is not built yet is `null`, and its entry is
 * not shown.
 */
import type {
  DashboardBreakpoint,
  DashboardPage,
  DashboardWidget,
  PageLayout,
} from '@dominevo/types/client'
import type { SelectionBarAction } from '@dominevo/viewer-kit'
import type { ReactElement, ReactNode, RefObject } from 'react'
import type { TileRead } from '../../dashboards/data/page-tiles'
import type { DraftEdit } from '../../dashboards/model/draft'
import { canHaveStyle } from '../../dashboards/model/style-sizes'
import type { CellSteps } from '../page/place'
import { TileNameInPlace } from './TileNameInPlace'
import { hasSettings, TileSettingsSheet } from './TileSettingsSheet'
import { TileStyleSheet } from './TileStyleSheet'
import { TileWhenSheet } from './TileWhenSheet'

/** What the page being arranged knows, for a sheet over it. */
export interface ArrangedPage {
  readonly breakpoint: DashboardBreakpoint
  readonly columns: number
  /** The stored layout of the breakpoint, nothing hidden. */
  readonly layout: PageLayout
  readonly steps: CellSteps
  readonly tileOf: (deviceId: number) => TileRead
  /** The sections of the page, with their titles. */
  readonly sections: DashboardPage['sections']
  /** Reads the devices of the page again. */
  readonly reload: () => void
  /** A widget as the page draws it, stored or not, at a size in cells. Nothing in it acts. */
  readonly draw: (widget: DashboardWidget, w: number, h: number) => ReactNode
  /** The same with tiles read elsewhere: of devices the page does not hold. */
  readonly drawWith: (tileOf: (deviceId: number) => TileRead) => ArrangedPage['draw']
}

export interface TileSheetProps {
  readonly widget: DashboardWidget
  readonly page: ArrangedPage
  /** Changes the draft; nothing reaches the hub before the dashboard is saved. */
  readonly edit: (edit: DraftEdit) => void
  readonly onClose: () => void
  /** The widget as the draft holds it now, on any page: what a late answer may still change. */
  readonly latest: (widgetId: string) => DashboardWidget | undefined
  /** What stands on the page in place of its tiles says here what the header's Done does meanwhile. */
  readonly ending: RefObject<InPlaceEnd | null>
}

/** Ends what stands on the page, keeping what the person typed in the draft. */
export type InPlaceEnd = () => void

export type TileSheet = (props: TileSheetProps) => ReactElement | null

export type TileSheetKind = 'style' | 'settings' | 'name' | 'when'

export const TILE_SHEETS: Readonly<Record<TileSheetKind, TileSheet | null>> = {
  style: TileStyleSheet,
  settings: TileSettingsSheet,
  name: TileNameInPlace,
  when: TileWhenSheet,
}

/** What is not a sheet: it stands on the page, in the place of its tiles. */
export const IN_PLACE: ReadonlySet<TileSheetKind> = new Set<TileSheetKind>(['name'])

/** The icon of each entry, by the viewer's names. */
const ICONS: Readonly<Record<TileSheetKind, string>> = {
  style: 'star',
  settings: 'settings',
  name: 'pencil',
  when: 'eye',
}

/** A sheet with nothing to choose for a widget is not offered for it. */
const OFFERED: Readonly<Record<TileSheetKind, (widget: DashboardWidget) => boolean>> = {
  style: canHaveStyle,
  settings: hasSettings,
  // The tile of the system draws no name of its own.
  name: (widget) => widget.widgetId !== 'system',
  when: () => true,
}

export interface TileActionsOptions {
  /** The chosen one; none, and only what needs none is offered. */
  readonly widget: DashboardWidget | undefined
  readonly sheets: Readonly<Record<TileSheetKind, TileSheet | null>>
  readonly text: (key: string) => string
  readonly onSheet: (kind: TileSheetKind) => void
  readonly onRemove: () => void
}

const KINDS: readonly TileSheetKind[] = ['style', 'settings', 'name', 'when']

export function tileActions(options: TileActionsOptions): readonly SelectionBarAction[] {
  const { widget, sheets, text, onSheet, onRemove } = options
  const offered = KINDS.filter(
    (kind) => sheets[kind] !== null && widget !== undefined && OFFERED[kind](widget),
  ).map((kind) => ({
    id: kind,
    label: text(`dashboardsApp.edit.${kind}`),
    icon: ICONS[kind],
    onPress: () => onSheet(kind),
  }))
  const remove = {
    id: 'remove',
    label: text('dashboardsApp.edit.remove'),
    icon: 'x',
    onPress: onRemove,
  }
  return [...offered, remove]
}
