/**
 * The bridge the desktop shell exposes to the viewer it serves
 * (`window.dominevoDesktop`, preload `preload-viewer.ts`).
 *
 * ONE file read by both sides: the shell's preload and main process import the
 * keys and channels, the viewer imports the types. The surface is deliberately
 * small and has NO trust decision on it: accepting a hub's certificate is a
 * shell-owned modal the viewer can only provoke through `prepareHub`, never
 * answer. A guard spec in `packages/desktop` pins the exact exposed keys.
 *
 * Self-contained (no imports): the desktop shell bundles this single file.
 */

/** Bumped when the bridge changes shape; a viewer bundle names the one it needs (`viewer-manifest.json`). */
export const DESKTOP_BRIDGE_API = 1

/** The property the preload defines on `window`. */
export const VIEWER_BRIDGE_GLOBAL = 'dominevoDesktop'

/** The EXACT set of keys on the bridge, in a stable order. */
export const VIEWER_BRIDGE_KEYS = [
  'bridgeApi',
  'shellVersion',
  'browseHubs',
  'prepareHub',
  'openAuthSession',
  'migratedHubUrls',
  'ackMigratedHubUrls',
] as const

export type ViewerBridgeKey = (typeof VIEWER_BRIDGE_KEYS)[number]

/** IPC channels, one per method. */
export const VIEWER_IPC = {
  browseHubs: 'dominevo:viewer:browse-hubs',
  prepareHub: 'dominevo:viewer:prepare-hub',
  openAuthSession: 'dominevo:viewer:open-auth-session',
  migratedHubUrls: 'dominevo:viewer:migrated-hub-urls',
  ackMigratedHubUrls: 'dominevo:viewer:ack-migrated-hub-urls',
  shellVersion: 'dominevo:viewer:shell-version-sync',
} as const

/** One hub found on the LAN (mDNS). */
export interface DesktopHubSuggestion {
  /** Base https URL, no trailing slash. */
  readonly url: string
  readonly label: string
  readonly hubId: string | null
  readonly version: string | null
}

export type DesktopBrowseHubsResult =
  | { readonly status: 'found'; readonly hubs: readonly DesktopHubSuggestion[] }
  | { readonly status: 'none' }
  | { readonly status: 'error'; readonly message: string }

/**
 * The outcome of making a hub reachable from the viewer's session.
 *
 * - `ready`: the hub answered and its certificate is trusted (OS chain or a
 *   pin the operator confirmed in the shell's own dialog); `origin` is what
 *   the viewer may now call.
 * - `declined`: the operator refused (or closed) the shell's trust dialog.
 * - `unreachable`: nothing answered; `detail` is a diagnostic line.
 * - `invalid`: not an http(s) hub address.
 */
export type DesktopPrepareHubResult =
  | { readonly status: 'ready'; readonly origin: string }
  | { readonly status: 'declined'; readonly origin: string }
  | { readonly status: 'unreachable'; readonly origin: string; readonly detail: string }
  | { readonly status: 'invalid' }

/**
 * The outcome of a sign-in flow run in a shell window.
 *
 * - `completed`: the flow ended at the app callback (`dominevo://auth-callback`);
 *   `callbackUrl` is that URL with its query, for the viewer to redeem.
 * - `cancelled`: the operator closed the window.
 * - `failed`: the window could not load the start page.
 */
export type DesktopAuthSessionResult =
  | { readonly status: 'completed'; readonly callbackUrl: string }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly reason: string }

export interface DesktopViewerBridge {
  readonly bridgeApi: number
  readonly shellVersion: string
  /** The hubs mDNS finds on this network (bounded, never throws). */
  browseHubs(): Promise<DesktopBrowseHubsResult>
  /** Probe a hub from the viewer's session; may raise the shell's trust dialog. */
  prepareHub(url: string): Promise<DesktopPrepareHubResult>
  /** Run a hub sign-in page in a shell window until it returns to the app callback. */
  openAuthSession(startUrl: string): Promise<DesktopAuthSessionResult>
  /** Hub addresses carried over from the pre-bundle viewer, to prefill the picker. Kept until acknowledged. */
  migratedHubUrls(): Promise<readonly string[]>
  /** The picker holds the migrated addresses: the shell may forget them. */
  ackMigratedHubUrls(): Promise<void>
}
