/**
 * The bottom padding a media page's own scroller needs. The shell draws its bar over the app body
 * and offers the height it covers (`useKitBottomInset`, host API 8); an older viewer has no such
 * hook and keeps the safe-area padding these pages always used.
 */
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKitBottomInset } from '@dominevo/viewer-kit'

/** `base` plus the kit inset when the host has one, else `base` plus the safe-area bottom. */
export function resolveBottomInset(
  base: number,
  kitInset: (() => number) | undefined,
  safeAreaBottom: number,
): number {
  return typeof kitInset === 'function' ? base + kitInset() : base + safeAreaBottom
}

export function useBottomInset(base: number): number {
  const insets = useSafeAreaInsets()
  return resolveBottomInset(base, useKitBottomInset, insets.bottom)
}
