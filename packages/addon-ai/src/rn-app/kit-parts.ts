/**
 * kit-parts — the pieces of the kit this app draws with, asserted present once.
 *
 * The kit's typings mark every later export `| undefined` ("absent on an older viewer"). This bundle declares `hostApi`
 * 29, so the host refuses to mount it on an older viewer; a missing export here means the host and the declaration
 * disagree, and failing at load with the name beats a blank screen.
 */
import * as kit from '@dominevo/viewer-kit'

function part<T>(value: T | undefined, name: string): T {
  if (value === undefined)
    throw new Error(`chat: the viewer does not provide ${name} (host API 29)`)
  return value
}

export const ActionSheet = part(kit.ActionSheet, 'ActionSheet')
export const Button = part(kit.Button, 'Button')
export const CONTROL = part(kit.CONTROL, 'CONTROL')
export const ICON = part(kit.ICON, 'ICON')
export const MODAL_DISMISS_SETTLE_MS = part(kit.MODAL_DISMISS_SETTLE_MS, 'MODAL_DISMISS_SETTLE_MS')
export const SCREEN_GUTTER = part(kit.SCREEN_GUTTER, 'SCREEN_GUTTER')
export const StatTile = part(kit.StatTile, 'StatTile')
export const TABULAR = part(kit.TABULAR, 'TABULAR')
export const useDateLocale = part(kit.useDateLocale, 'useDateLocale')
export const useKitAi = part(kit.useKitAi, 'useKitAi')
export const useKitCatalog = part(kit.useKitCatalog, 'useKitCatalog')
export const useKitClipboard = part(kit.useKitClipboard, 'useKitClipboard')
export const useKitStorage = part(kit.useKitStorage, 'useKitStorage')
export const waitMs = part(kit.waitMs, 'waitMs')

const noOpenDevice = (): null => null
/** Host API 34. `null` on an older viewer, which cannot open a device. Decided once, as every hook has to be. */
export const useOpenDevice: () => kit.KitOpenDevice | null =
  typeof kit.useKitOpenDevice === 'function' ? kit.useKitOpenDevice : noOpenDevice
