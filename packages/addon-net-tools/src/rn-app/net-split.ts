/**
 * net-split — which second shell a wide window draws beside the active one, pure. The choice is kept per
 * machine while the app is open; a closed shell or one that became the active shell is simply not drawn.
 */
export interface SplitTab {
  readonly shells: readonly { readonly id: string }[]
  readonly activeShell: string | null
}

/** The shell to draw beside the active one, or `null`: it must still be open and must not be the active one. */
export function besideOf(tab: SplitTab, kept: string | null): string | null {
  if (kept === null || kept === tab.activeShell) return null
  return tab.shells.some((s) => s.id === kept) ? kept : null
}

/** Turning side by side on: the shell after the active one, wrapping round; `null` with a single shell. */
export function nextBeside(tab: SplitTab): string | null {
  if (tab.shells.length < 2) return null
  const index = tab.shells.findIndex((s) => s.id === tab.activeShell)
  return tab.shells[(index + 1) % tab.shells.length]?.id ?? null
}

/** Picking a shell while two are on screen: picking the one beside swaps the two. */
export function besideAfterSelect(
  tab: SplitTab,
  beside: string | null,
  picked: string,
): string | null {
  if (beside === null) return null
  return picked === beside ? tab.activeShell : beside
}
