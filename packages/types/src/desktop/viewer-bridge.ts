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

/**
 * Bumped when the bridge changes shape; a viewer bundle names the one it needs
 * (`viewer-manifest.json`). A page that may run in an older shell checks
 * `bridgeApi` before it calls a method a later version added.
 */
export const DESKTOP_BRIDGE_API = 4

/** The property the preload defines on `window`. */
export const VIEWER_BRIDGE_GLOBAL = 'dominevoDesktop'

/** The EXACT set of keys on the bridge, in a stable order. */
export const VIEWER_BRIDGE_KEYS = [
  'bridgeApi',
  'shellVersion',
  'browseHubs',
  'prepareHub',
  'openAuthSession',
  'cancelAuthSession',
  'migratedHubUrls',
  'ackMigratedHubUrls',
  'openAppView',
  'setAppViewBounds',
  'closeAppView',
  'onAppViewState',
  'appVersion',
  'updateStatus',
  'onUpdateStatus',
  'installUpdate',
  'forgetHubCertificate',
  'holdKeys',
  'downloadHubFile',
] as const

export type ViewerBridgeKey = (typeof VIEWER_BRIDGE_KEYS)[number]

/** IPC channels, one per method. */
export const VIEWER_IPC = {
  browseHubs: 'dominevo:viewer:browse-hubs',
  prepareHub: 'dominevo:viewer:prepare-hub',
  openAuthSession: 'dominevo:viewer:open-auth-session',
  cancelAuthSession: 'dominevo:viewer:cancel-auth-session',
  migratedHubUrls: 'dominevo:viewer:migrated-hub-urls',
  ackMigratedHubUrls: 'dominevo:viewer:ack-migrated-hub-urls',
  shellVersion: 'dominevo:viewer:shell-version-sync',
  openAppView: 'dominevo:viewer:open-app-view',
  setAppViewBounds: 'dominevo:viewer:set-app-view-bounds',
  closeAppView: 'dominevo:viewer:close-app-view',
  appViewState: 'dominevo:viewer:app-view-state',
  appVersion: 'dominevo:viewer:app-version',
  updateStatus: 'dominevo:viewer:update-status',
  updateStatusChanged: 'dominevo:viewer:update-status-changed',
  installUpdate: 'dominevo:viewer:install-update',
  forgetHubCertificate: 'dominevo:viewer:forget-hub-certificate',
  holdKeys: 'dominevo:viewer:hold-keys',
  downloadHubFile: 'dominevo:viewer:download-hub-file',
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
 * - `pin-mismatch`: a certificate pin is already held for this host and the hub
 *   now presents another; the shell shows it but cannot accept it. The way out
 *   is forgetting the held certificate (`forgetHubCertificate`), then asking again.
 * - `unreachable`: nothing answered; `detail` is a diagnostic line.
 * - `invalid`: not an http(s) hub address.
 */
export type DesktopPrepareHubResult =
  | { readonly status: 'ready'; readonly origin: string }
  | { readonly status: 'declined'; readonly origin: string }
  | { readonly status: 'pin-mismatch'; readonly origin: string }
  | {
      readonly status: 'unreachable'
      readonly origin: string
      readonly detail: string
    }
  | { readonly status: 'invalid' }

/**
 * The outcome of a sign-in flow run in a shell window.
 *
 * - `completed`: the flow ended at the app callback (`dominevo://auth-callback`);
 *   `callbackUrl` is that URL with its query, for the viewer to redeem.
 * - `cancelled`: the operator closed the window.
 * - `failed`: the window could not load the start page, or the sign-in timed out (`reason: 'timeout'`).
 */
export type DesktopAuthSessionResult =
  | { readonly status: 'completed'; readonly callbackUrl: string }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly reason: string }

/** A rectangle in the viewer window's content area, CSS pixels from its top-left. */
export interface DesktopAppViewBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * Ask the shell to frame a hub app in a hub-session view over the viewer window.
 * `hubOrigin` must be an origin `prepareHub` answered `ready` for; `handoffUrl` is
 * the hub's one-time sign-in landing (`/api/auth/browser-handoff?…`) on that origin,
 * loaded first so the view's own session is signed in; `loadAfter` is the hub path
 * (`/…`) shown once the handoff landed, or `null` to stay on the landing.
 */
export interface DesktopOpenAppViewRequest {
  readonly hubOrigin: string
  readonly handoffUrl: string
  readonly loadAfter: string | null
  readonly bounds: DesktopAppViewBounds
}

/** Why the shell refused to open or resize a view. Also written to the shell log. */
export type DesktopAppViewRefusal =
  | 'invalid-request'
  | 'origin-not-prepared'
  | 'handoff-outside-origin'
  | 'invalid-bounds'
  | 'view-limit'
  | 'no-window'
  | 'unknown-view'

export type DesktopOpenAppViewResult =
  | { readonly status: 'open'; readonly viewId: string }
  | { readonly status: 'refused'; readonly reason: DesktopAppViewRefusal }

/** `loaded`: the app page finished loading; `failed`: the handoff or the page did not load; `closed`: the view is gone. */
export interface DesktopAppViewState {
  readonly kind: 'loaded' | 'failed' | 'closed'
  readonly reason?: string
}

/**
 * Where the shell's auto-updater stands (bridge API 3). `ready` means the update
 * is downloaded AND installable now (on macOS: staged by the native updater);
 * before that it is `downloading`, so a `ready` never leads to a refused install.
 */
export type DesktopUpdateStatus =
  | { readonly state: 'idle' }
  | { readonly state: 'checking' }
  | { readonly state: 'downloading'; readonly percent: number }
  | { readonly state: 'ready'; readonly version: string }
  | { readonly state: 'error'; readonly reason: string }

/** `no-update`: nothing is downloaded. `refused-not-staged`: the native updater cannot install yet; the app did not quit. */
export type DesktopInstallUpdateResult =
  | { readonly status: 'installing' }
  | { readonly status: 'no-update' }
  | { readonly status: 'refused-not-staged' }
  | { readonly status: 'failed'; readonly message: string }

/**
 * `forgotten`: the pin for the hub's host is dropped (nothing is trusted by it: the
 * next `prepareHub` asks the operator in the shell's own dialog). `not-pinned`: none was held.
 */
export type DesktopForgetCertificateResult =
  | { readonly status: 'forgotten' }
  | { readonly status: 'not-pinned' }
  | { readonly status: 'failed'; readonly reason: string }

/**
 * The ONLY keys a page may keep from the window's menu (bridge API 4): Ctrl plus
 * one letter, no other modifier. They are the control letters the menu takes on
 * Windows and Linux (reload, close, quit, minimise, and the edit commands) that a
 * terminal needs. Nothing with Shift, Alt or a function key is on the list, so
 * the window can always be reloaded or closed from the keyboard.
 */
export const DESKTOP_HOLDABLE_KEYS = [
  'ctrl+a',
  'ctrl+c',
  'ctrl+m',
  'ctrl+q',
  'ctrl+r',
  'ctrl+v',
  'ctrl+w',
  'ctrl+x',
  'ctrl+y',
  'ctrl+z',
] as const

export type DesktopHoldableKey = (typeof DESKTOP_HOLDABLE_KEYS)[number]

/**
 * One file of a hub for the shell to save (bridge API 4). `url` is an absolute
 * http(s) address on an origin `prepareHub` answered `ready` for. `headers` may
 * carry `Authorization` and nothing else: the shell sends it to that origin only
 * and follows no redirect. `suggestedName` is a hint the shell reduces to a plain
 * file name; the operator picks the place in the system save dialog.
 */
export interface DesktopHubFileRequest {
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
  readonly suggestedName?: string
}

/** Why the shell did not even ask the hub. Also written to the shell log. */
export type DesktopHubFileRefusal =
  | 'not-allowed'
  | 'invalid-request'
  | 'not-a-web-url'
  | 'origin-not-prepared'
  | 'header-not-allowed'
  | 'no-window'

/**
 * - `saved`: the file is on disk where the operator chose.
 * - `cancelled`: the operator closed the save dialog; nothing was written.
 * - `refused`: the request was not acceptable; the hub was never asked.
 * - `failed`: the hub did not hand the file over. `httpStatus` is its answer
 *   (401, 403, 404...), or `null` when there was none: no connection, a redirect
 *   (never followed), an answer that stopped arriving, a window closed or an app
 *   quit while it was being saved, or a file that could not be written. The
 *   chosen file is untouched and the partial file is removed. Only a crash or a
 *   kill of the app can leave a partial behind, as `<name>.<hex>.part` beside
 *   the chosen place.
 */
export type DesktopHubFileResult =
  | { readonly status: 'saved' }
  | { readonly status: 'cancelled' }
  | { readonly status: 'refused'; readonly reason: DesktopHubFileRefusal }
  | { readonly status: 'failed'; readonly httpStatus: number | null }

export interface DesktopViewerBridge {
  readonly bridgeApi: number
  readonly shellVersion: string
  /** The hubs mDNS finds on this network (bounded, never throws). */
  browseHubs(): Promise<DesktopBrowseHubsResult>
  /** Probe a hub from the viewer's session; may raise the shell's trust dialog. */
  prepareHub(url: string): Promise<DesktopPrepareHubResult>
  /** Run a hub sign-in page in a shell window until it returns to the app callback. */
  openAuthSession(startUrl: string): Promise<DesktopAuthSessionResult>
  /** Close the pending sign-in window, if any; its session settles `cancelled`. Idempotent. */
  cancelAuthSession(): Promise<void>
  /** Hub addresses carried over from the pre-bundle viewer, to prefill the picker. Kept until acknowledged. */
  migratedHubUrls(): Promise<readonly string[]>
  /** The picker holds the migrated addresses: the shell may forget them. */
  ackMigratedHubUrls(): Promise<void>
  /** Frame a hub app in a hub-session view (bridge API 2). The view never gets the bridge, and the page never sees a token or cookie. */
  openAppView(request: DesktopOpenAppViewRequest): Promise<DesktopOpenAppViewResult>
  /** Move the view to the placeholder's new rectangle; resolves with a refusal reason, or `null`. */
  setAppViewBounds(
    viewId: string,
    bounds: DesktopAppViewBounds,
  ): Promise<DesktopAppViewRefusal | null>
  /** Close the view and free it. Idempotent. */
  closeAppView(viewId: string): Promise<void>
  /** Subscribe to view state changes; returns the unsubscribe. */
  onAppViewState(listener: (viewId: string, state: DesktopAppViewState) => void): () => void
  /** The installed app version (bridge API 3). */
  appVersion(): Promise<string>
  /** The updater's current status. */
  updateStatus(): Promise<DesktopUpdateStatus>
  /** Subscribe to updater status changes; returns the unsubscribe. */
  onUpdateStatus(listener: (status: DesktopUpdateStatus) => void): () => void
  /** Quit and install the staged update. Never quits when the update is not installable. */
  installUpdate(): Promise<DesktopInstallUpdateResult>
  /** Drop the certificate pin held for a hub (`https://host[:port]`) so a CHANGED root can be reviewed and accepted again. Trusts nothing itself. */
  forgetHubCertificate(origin: string): Promise<DesktopForgetCertificateResult>
  /**
   * Keep these keys for the page (bridge API 4): while held, the window's menu does
   * not take them and the page receives them as ordinary key events. Each call
   * REPLACES the list; an empty list releases. Resolves with the keys the shell
   * accepted: always empty on macOS, and empty when the page does not have the
   * keyboard. The shell drops the hold by itself when the page navigates, reloads,
   * crashes or loses the keyboard, so the page declares again on every focus.
   * A page loaded in a framed app view has no bridge and cannot hold keys.
   */
  holdKeys(keys: readonly DesktopHoldableKey[]): Promise<readonly DesktopHoldableKey[]>
  /**
   * Save one file of the hub (bridge API 4): the shell fetches it with the given
   * `Authorization`, and only when the hub answers with the file does it show the
   * system save dialog and write it. Resolves when the file is written, or with why
   * it was not. Never throws.
   */
  downloadHubFile(request: DesktopHubFileRequest): Promise<DesktopHubFileResult>
}
