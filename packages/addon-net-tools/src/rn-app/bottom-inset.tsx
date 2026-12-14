/**
 * The room the shell's bottom bar takes from the app body (host API 8): the bar floats over the
 * body, so a scroller ends with this spacer and its last row can be scrolled clear of the bar.
 * A viewer older than host API 8 has no `useKitBottomInset` and still pads the body itself: no spacer.
 */
import React from 'react'
import { View } from 'react-native'
import { useKitBottomInset } from '@dominevo/viewer-kit'

/** The bar's height when the host offers it, else 0. */
export function resolveBarInset(kitInset: (() => number) | undefined): number {
  return typeof kitInset === 'function' ? kitInset() : 0
}

export function BottomInsetSpacer(): React.JSX.Element | null {
  const height = resolveBarInset(useKitBottomInset)
  // ui-check-ok: the bar's measured height, not a design token
  return height > 0 ? <View style={{ height }} testID="bottom-inset-spacer" /> : null
}
