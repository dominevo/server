/** What the host's Back handler needs from the plugin's navigation container. */
export interface BackTarget {
  readonly isReady: () => boolean
  readonly canGoBack: () => boolean
  readonly goBack: () => void
}

/** What leaving every page at once needs from it. */
export interface RootTarget extends BackTarget {
  readonly dispatch: (action: { readonly type: 'POP_TO_TOP' }) => void
}

/**
 * Leaves every screen above the stack's root (a section picked in the side column), in one action: a
 * page that holds its removal replays that action, and the person lands on the root. Answers whether
 * the root is on screen now; `false` while a page holds.
 */
export function popToRoot(nav: RootTarget | null): boolean {
  if (nav === null || !nav.isReady() || !nav.canGoBack()) return true
  nav.dispatch({ type: 'POP_TO_TOP' })
  return !nav.canGoBack()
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
