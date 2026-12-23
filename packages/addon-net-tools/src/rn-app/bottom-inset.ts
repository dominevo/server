/**
 * The room the shell's bottom bar takes from the app body (host API 8). A screen scroller does not pad
 * itself: it is a `KitScreenScroll` (host API 13), which adds this inset to its own bottom padding.
 * Only the terminal's key bar and the paste bar, which stand above the bar, read the number directly.
 */

/** The bar's height when the host offers it, else 0. */
export function resolveBarInset(kitInset: (() => number) | undefined): number {
  return typeof kitInset === 'function' ? kitInset() : 0
}
