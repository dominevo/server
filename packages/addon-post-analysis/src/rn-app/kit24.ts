/**
 * kit24 — the viewer-kit exports of host API 21 and 24 this app uses. The bundle declares `hostApi` 24, so a viewer
 * that loads it carries them; the kit types still allow their absence, so each is resolved once here and a viewer
 * that lacks one fails with its name at load instead of drawing a hole.
 */
import * as kit from '@dominevo/viewer-kit'

function present<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`The viewer lacks ${name} (host API 24 is required)`)
  return value
}

export const FilterChip = present(kit.FilterChip, 'FilterChip')
export const ActionSheet = present(kit.ActionSheet, 'ActionSheet')
export const ErrorState = present(kit.ErrorState, 'ErrorState')
export const SheetIconButton = present(kit.SheetIconButton, 'SheetIconButton')
export const SegmentedControl = present(kit.SegmentedControl, 'SegmentedControl')
export const TextField = present(kit.TextField, 'TextField')
export const SaveDiscardBar = present(kit.SaveDiscardBar, 'SaveDiscardBar')
export const Button = present(kit.Button, 'Button')
export const SwatchGrid = present(kit.SwatchGrid, 'SwatchGrid')
/** The bottom bar's inset (host API 8) and the padding helper (host API 13): a list pads its content by them. */
export const useKitBottomInset = present(kit.useKitBottomInset, 'useKitBottomInset')
export const kitScrollBottomPadding = present(kit.kitScrollBottomPadding, 'kitScrollBottomPadding')
