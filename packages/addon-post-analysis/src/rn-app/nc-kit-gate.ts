/**
 * nc-kit-gate — which host API 10 exports does this viewer carry? The bundle declares `hostApi` 19 (planning#1289: the media gallery), so an older viewer does not load it; "This phone" and
 * the launch parameters still appear only when the exports are really there. Detecting the exports (never a version number) is the pattern the host API documents for later additions.
 */

/** The exports that make the "This phone" page possible. */
export const PHONE_KIT_EXPORTS = ['useKitPushStatus', 'useKitSendTestPush'] as const

/** The export that opens the app at a place. */
export const LAUNCH_KIT_EXPORTS = ['useKitLaunchParams'] as const

/** The exports that make the Activity timeline possible (host API 7): the timeline, the media viewer and the hand-over of a file. */
export const ACTIVITY_KIT_COMPONENTS = ['Timeline', 'MediaViewer'] as const
export const ACTIVITY_KIT_HOOKS = ['useMediaDownload'] as const

/** A component is a function, or an object React made of one (`memo`, `forwardRef`: it carries `$$typeof`). */
function hasComponents(kit: Readonly<Record<string, unknown>>, names: readonly string[]): boolean {
  return names.every((name) => {
    const value = kit[name]
    if (typeof value === 'function') return true
    return typeof value === 'object' && value !== null && '$$typeof' in value
  })
}

function hasFunctions(kit: Readonly<Record<string, unknown>>, names: readonly string[]): boolean {
  return names.every((name) => typeof kit[name] === 'function')
}

export function supportsPhone(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, PHONE_KIT_EXPORTS)
}

export function supportsLaunchParams(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, LAUNCH_KIT_EXPORTS)
}

/** An older host keeps the History list: the Activity timeline needs the timeline core and the media hand-over. */
export function supportsActivity(kit: Readonly<Record<string, unknown>>): boolean {
  return hasComponents(kit, ACTIVITY_KIT_COMPONENTS) && hasFunctions(kit, ACTIVITY_KIT_HOOKS)
}

/** The optional text and hand-over exports: each is used when present, the app keeps its own fallback otherwise. */
export function supportsRichText(kit: Readonly<Record<string, unknown>>): boolean {
  return hasComponents(kit, ['KitRichText'])
}

export function supportsClipboard(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, ['useKitClipboard'])
}

export function supportsShareFile(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, ['useKitShareFile'])
}

/** The viewer's one selector (host API 14): an older host keeps the app's own pickers. */
export function supportsSelector(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, ['Selector'])
}

/**
 * The test panel's group picker and call simulation (host API 17). `groupId` on the test push is ignored by a host older than 20
 * (the kit exposes no host API number at runtime), so the group picker is offered where the call hook exists, the
 * one export that proves host 17; on a 17-19 host a group test is sent as the plain test.
 */
export const TEST_CALL_KIT_EXPORTS = ['useKitSendTestCall'] as const

export function supportsTestCall(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, TEST_CALL_KIT_EXPORTS)
}

/**
 * The notification's media gallery (host API 19). The app declares `hostApi` 19, so a viewer that loads it has
 * the gallery; the check stays by presence, and a host without it draws a sentence instead of a local copy.
 */
export function supportsGallery(kit: Readonly<Record<string, unknown>>): boolean {
  return hasComponents(kit, ['MediaGallery'])
}

/** Sharing a picture by its URL (host API 16). */
export function supportsShareMedia(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, ['useKitShareMedia'])
}

/** The page the app had open, brought back at the next opening (host API 35). */
export function supportsPlace(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, ['useKitPlace'])
}
