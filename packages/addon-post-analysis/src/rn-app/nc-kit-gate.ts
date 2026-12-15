/**
 * nc-kit-gate — which host API 10 exports does this viewer carry? The bundle keeps its older `hostApi` so an old
 * viewer still loads the app; "This phone" and the launch parameters appear only when the exports are really
 * there. Detecting the exports (never a version number) is the pattern the host API documents for later additions.
 */

/** The exports that make the "This phone" page possible. */
export const PHONE_KIT_EXPORTS = ['useKitPushStatus', 'useKitSendTestPush'] as const

/** The export that opens the app at a place. */
export const LAUNCH_KIT_EXPORTS = ['useKitLaunchParams'] as const

function hasFunctions(kit: Readonly<Record<string, unknown>>, names: readonly string[]): boolean {
  return names.every((name) => typeof kit[name] === 'function')
}

export function supportsPhone(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, PHONE_KIT_EXPORTS)
}

export function supportsLaunchParams(kit: Readonly<Record<string, unknown>>): boolean {
  return hasFunctions(kit, LAUNCH_KIT_EXPORTS)
}
