/** What the host's Back handler needs from the plugin's navigation container. */
export interface BackTarget {
  readonly isReady: () => boolean
  readonly canGoBack: () => boolean
  readonly goBack: () => void
}

/** More screens than anybody stacks: the loop below ends even if the container never says it is at its root. */
const MAX_POPS = 100

/** Leaves every screen above the stack's root (a section picked in the side column). */
export function popToRoot(nav: BackTarget | null): void {
  for (let i = 0; i < MAX_POPS; i += 1) if (!popStack(nav)) return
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
