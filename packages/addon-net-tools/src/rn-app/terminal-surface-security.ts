/**
 * What keeps the terminal page apart from the app. The page runs a third-party library and holds no
 * secret; these three facts are the whole boundary, so they are named here and pinned by a spec.
 */

/** The frame's sandbox: scripts only. No `allow-same-origin`: the page gets an opaque origin, so it can neither read the session cookie nor reach the app. */
export const FRAME_SANDBOX = 'allow-scripts'

/** The WebView loads the inline document (`about:blank`) and nothing from the network. */
export const WEBVIEW_ORIGIN_WHITELIST: readonly string[] = ['about:blank']

/** A message counts only when it comes from the page this surface drew, never another frame or window. */
export function isFromPage(source: unknown, pageWindow: unknown): boolean {
  return pageWindow !== null && pageWindow !== undefined && source === pageWindow
}
