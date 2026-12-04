/** What the host's Back handler needs from the plugin's navigation container. */
export interface BackTarget {
  readonly isReady: () => boolean
  readonly canGoBack: () => boolean
  readonly goBack: () => void
}

/**
 * The host's Back: pop the plugin's stack and say it was handled; at the stack root (or before the
 * container is ready) answer `false` so the host leaves the app.
 */
export function popStack(nav: BackTarget | null): boolean {
  if (nav === null || !nav.isReady() || !nav.canGoBack()) return false
  nav.goBack()
  return true
}
