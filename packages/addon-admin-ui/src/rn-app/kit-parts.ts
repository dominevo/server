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
