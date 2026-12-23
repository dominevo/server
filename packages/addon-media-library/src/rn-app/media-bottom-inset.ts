/**
 * The bottom padding a media page's own scroller needs. The shell draws its bar over the app body
 * and offers the height it covers (`useKitBottomInset`, host API 8); an older viewer has no such
 * hook and keeps the safe-area padding these pages always used.
 */
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKitBottomInset } from '@dominevo/viewer-kit'
import { useActiveCast } from './use-media-cast.js'

/** What a page's scroller adds at its end so its last row clears the "Playing on <TV>" bar. */
export const CAST_BAR_SPACE = 76

/**
 * `base` plus what covers the page's bottom: the kit inset when the host has one (never less than
 * the safe area, which a pushed page with the bar hidden still needs), else the safe-area bottom.
 */
export function resolveBottomInset(
  base: number,
  kitInset: (() => number) | undefined,
  safeAreaBottom: number,
): number {
  return typeof kitInset === 'function'
    ? base + Math.max(kitInset(), safeAreaBottom)
    : base + safeAreaBottom
}

/** Where the foot of the page is: what the bar itself sits on. */
export function useFootInset(base: number): number {
  const insets = useSafeAreaInsets()
  return resolveBottomInset(base, useKitBottomInset, insets.bottom)
}

/** The padding of a page's scroller: the foot, plus the bar while something plays on a TV. */
export function useBottomInset(base: number): number {
  const foot = useFootInset(base)
  return useActiveCast() === null ? foot : foot + CAST_BAR_SPACE
}
