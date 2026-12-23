/**
 * kit-parts — the host API 25 pieces this app draws with, asserted present once.
 *
 * The kit's typings mark every API 21 to 25 export `| undefined` ("absent on an older viewer"). This bundle
 * declares `hostApi` 25, so the host refuses to mount it on an older viewer; a missing export here means the
 * host and the declaration disagree, and failing at load with the name beats a blank screen.
 */
import * as kit from '@dominevo/viewer-kit'

function part<T>(value: T | undefined, name: string): T {
  if (value === undefined)
    throw new Error(`intercom: the viewer does not provide ${name} (host API 25)`)
  return value
}

export const Row = part(kit.Row, 'Row')
export const SCREEN_GUTTER = part(kit.SCREEN_GUTTER, 'SCREEN_GUTTER')
export const useKitWalkie = part(kit.useKitWalkie, 'useKitWalkie')
export const useKitOpenHostScreen = part(kit.useKitOpenHostScreen, 'useKitOpenHostScreen')
export const useKitCatalog = part(kit.useKitCatalog, 'useKitCatalog')
