/**
 * kit-parts — the host API 25 pieces this app draws with, asserted present once.
 *
 * The kit's typings mark every API 24 and 25 export `| undefined` ("absent on an older viewer"). This bundle
 * declares `hostApi` 25, so the host refuses to mount it on an older viewer; a missing export here means the
 * host and the declaration disagree, and failing at load with the name beats a blank screen.
 */
import * as kit from '@dominevo/viewer-kit'

function part<T>(value: T | undefined, name: string): T {
  if (value === undefined)
    throw new Error(`calendar: the viewer does not provide ${name} (host API 25)`)
  return value
}

export const Button = part(kit.Button, 'Button')
export const Row = part(kit.Row, 'Row')
export const TimeGrid = part(kit.TimeGrid, 'TimeGrid')
export const TIME_GRID_GUTTER = part(kit.TIME_GRID_GUTTER, 'TIME_GRID_GUTTER')
export const SwatchGrid = part(kit.SwatchGrid, 'SwatchGrid')
export const TextField = part(kit.TextField, 'TextField')
export const SegmentedControl = part(kit.SegmentedControl, 'SegmentedControl')
export const ActionSheet = part(kit.ActionSheet, 'ActionSheet')
export const Selector = part(kit.Selector, 'Selector')
export const ErrorState = part(kit.ErrorState, 'ErrorState')
export const FilterChip = part(kit.FilterChip, 'FilterChip')
export const SheetIconButton = part(kit.SheetIconButton, 'SheetIconButton')
export const SHEET_ICON_BUTTON_SIZE = part(kit.SHEET_ICON_BUTTON_SIZE, 'SHEET_ICON_BUTTON_SIZE')
export const SCREEN_GUTTER = part(kit.SCREEN_GUTTER, 'SCREEN_GUTTER')
export const CONTROL = part(kit.CONTROL, 'CONTROL')
export const ICON = part(kit.ICON, 'ICON')
export const TABULAR = part(kit.TABULAR, 'TABULAR')
export const withAlpha = part(kit.withAlpha, 'withAlpha')
export const useDateLocale = part(kit.useDateLocale, 'useDateLocale')
export const weekdayInitials = part(kit.weekdayInitials, 'weekdayInitials')
export const useKitBottomInset = part(kit.useKitBottomInset, 'useKitBottomInset')
export const useKitWideDetailLayout = part(kit.useKitWideDetailLayout, 'useKitWideDetailLayout')
export const remainingDismissMs = part(kit.remainingDismissMs, 'remainingDismissMs')
export const waitMs = part(kit.waitMs, 'waitMs')
export const useKitFeature = part(kit.useKitFeature, 'useKitFeature')
export const useKitHubStorage = part(kit.useKitHubStorage, 'useKitHubStorage')
export const useKitCatalog = part(kit.useKitCatalog, 'useKitCatalog')
export const useKitFeatureRetry = part(kit.useKitFeatureRetry, 'useKitFeatureRetry')
export const KIT_THEME = part(kit.KIT_THEME, 'KIT_THEME')

/**
 * How many sections the bar of this viewer takes. Not asserted: it came with host API 26, after the one this app declares,
 * and a viewer without it takes four.
 */
export const MAX_SECTIONS: number = kit.KIT_MAX_APP_SECTIONS ?? 4
