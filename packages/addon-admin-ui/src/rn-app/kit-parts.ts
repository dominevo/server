/**
 * The pieces of the kit this app needs that the kit's typings mark "absent on an older viewer". The
 * bundle declares host API 37, so the viewer does not mount it without them: a missing one means the
 * host and the declaration disagree, and failing at load with its name beats a blank screen.
 */
import * as kit from '@dominevo/viewer-kit'

function part<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`dashboards: the viewer does not provide ${name} (host API 37)`)
  }
  return value
}

export const useKitCatalog = part(kit.useKitCatalog, 'useKitCatalog')
export const useKitPlace = part(kit.useKitPlace, 'useKitPlace')
export const useKitHubConnection = part(kit.useKitHubConnection, 'useKitHubConnection')
export const useKitDeviceChanges = part(kit.useKitDeviceChanges, 'useKitDeviceChanges')
export const useKitValueDrag = part(kit.useKitValueDrag, 'useKitValueDrag')
export const Button = part(kit.Button, 'Button')
export const KitRemotePad = part(kit.KitRemotePad, 'KitRemotePad')
export const SegmentedControl = part(kit.SegmentedControl, 'SegmentedControl')
export const KitCameraPicture = part(kit.KitCameraPicture, 'KitCameraPicture')
export const useKitOpenDevice = part(kit.useKitOpenDevice, 'useKitOpenDevice')
export const useDateLocale = part(kit.useDateLocale, 'useDateLocale')

/**
 * Host API 40, and absent on a viewer older than that: the app is read-only there. Asked by presence,
 * never through `part`, so the bundle still loads on the host it declares (37).
 */
export const KitEditGrid = kit.KitEditGrid
export const SheetIconButton = part(kit.SheetIconButton, 'SheetIconButton')
export const TextField = part(kit.TextField, 'TextField')
/** What can be done with the chosen tile (host API 33; its soft look came with 40, as arranging did). */
export const SelectionBar = part(kit.SelectionBar, 'SelectionBar')
