/**
 * kit-parts — the pieces of the kit this app draws with, asserted present once.
 *
 * The kit's typings mark every later export `| undefined` ("absent on an older viewer"). This bundle declares `hostApi`
 * 29, so the host refuses to mount it on an older viewer; a missing export here means the host and the declaration
 * disagree, and failing at load with the name beats a blank screen.
 */
import * as kit from '@dominevo/viewer-kit'
import { isPhotosHook, type KitPhotos } from './photo-kit.js'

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
export const Row = part(kit.Row, 'Row')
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

const noPhotos = (): null => null
const kitImages: unknown = 'useKitImages' in kit ? Reflect.get(kit, 'useKitImages') : undefined
/** `null` on an older viewer: there no photo can be added, and nothing says it could. Decided once, as every hook has to be. */
export const useKitPhotos: () => KitPhotos | null = isPhotosHook(kitImages)
  ? () => kitImages('photos')
  : noPhotos

/** The pieces the list of past chats is drawn and kept with, all of host API 33 or older. */
export interface PastParts {
  readonly useKitFiles: (namespace: string) => kit.KitFiles
  readonly SelectionBar: NonNullable<typeof kit.SelectionBar>
  readonly ErrorState: NonNullable<typeof kit.ErrorState>
  readonly withAlpha: NonNullable<typeof kit.withAlpha>
}

/**
 * Whether the viewer deletes an app's files when another person signs in or the hub is removed: only there may a chat
 * be kept. Newer than the kit's typings, so looked for by its name.
 */
const FILES_END_WITH_PERSON = 'KIT_FILES_END_WITH_PERSON'

function pastParts(): PastParts | null {
  if (!(FILES_END_WITH_PERSON in kit) || Reflect.get(kit, FILES_END_WITH_PERSON) !== true)
    return null
  return {
    useKitFiles: part(kit.useKitFiles, 'useKitFiles'),
    SelectionBar: part(kit.SelectionBar, 'SelectionBar'),
    ErrorState: part(kit.ErrorState, 'ErrorState'),
    withAlpha: part(kit.withAlpha, 'withAlpha'),
  }
}
/** `null`: no chat is kept, and the app says so. Decided once, as every hook has to be. */
export const PAST: PastParts | null = pastParts()
