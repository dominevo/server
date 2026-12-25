/**
 * net-gate — does this viewer carry the host API 9 kit the multi-host shell is built on? The bundle still
 * declares the older `hostApi` so an old viewer loads it at all; the new shell opens only when every export that
 * arrived with API 9 is really there, and an older viewer gets the page it always had (`NetPluginApp`).
 * Detecting the exports (never a version number) is the pattern the host API documents for later additions.
 */

/** The exports API 9 added that the shell uses: storage, closable tabs, the wide breakpoint, the frame keep-alive. */
export const MULTI_HOST_KIT_EXPORTS = [
  'useKitStorage',
  'SegmentedTabs',
  'useKitKeepFrame',
  'KIT_WIDE_BREAKPOINT',
] as const

export function supportsMultiHost(kit: Readonly<Record<string, unknown>>): boolean {
  return MULTI_HOST_KIT_EXPORTS.every((name) =>
    name === 'KIT_WIDE_BREAKPOINT'
      ? typeof kit[name] === 'number'
      : typeof kit[name] === 'function',
  )
}

/** What the screens that open, share and edit a file are built on, the newest of it from API 31. */
export const FILE_SCREEN_KIT_EXPORTS = [
  'plainLogLines',
  'appendLogText',
  'prependLogText',
  'KitPdfView',
  'SaveDiscardBar',
  'ActionSheet',
  'ErrorState',
  'SheetIconButton',
  'ProgressStrip',
  'useKitShareMedia',
] as const

/** Without them a file is downloaded, as before. */
export function supportsFileScreens(kit: Readonly<Record<string, unknown>>): boolean {
  return FILE_SCREEN_KIT_EXPORTS.every((name) => typeof kit[name] === 'function')
}
