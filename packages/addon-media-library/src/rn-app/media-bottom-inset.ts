/**
 * The bottom padding a media page's own scroller needs. The shell draws its bar over the app body
 * and offers the height it covers (`useKitBottomInset`, host API 8); an older viewer has no such
 * hook and keeps the safe-area padding these pages always used.
 */
import { useIsFocused } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKitBottomInset } from '@dominevo/viewer-kit'
import { useActiveCast } from './use-media-cast.js'

/** The lines "Playing on <TV>" may take in the bar: a second one on a phone, so the name is whole. */
export const CAST_BAR_WHERE_LINES = 2
/** The line height of that text, and of the title under it. */
export const CAST_BAR_WHERE_LINE_HEIGHT = 16
export const CAST_BAR_TITLE_LINE_HEIGHT = 18
/** The room the bar takes with its picture as the tallest thing in it (one line of "Playing on"). */
const CAST_BAR_SPACE_ONE_LINE = 76
const CAST_BAR_PICTURE_HEIGHT = 40
const CAST_BAR_TEXT_GAP = 2
/**
 * What a page's scroller adds at its end so its last row clears the "Playing on <TV>" bar, at the
 * bar's tallest: the text column with every line of "Playing on" taken, where it outgrows the picture.
 */
export const CAST_BAR_SPACE =
  CAST_BAR_SPACE_ONE_LINE +
  Math.max(
    0,
    CAST_BAR_WHERE_LINES * CAST_BAR_WHERE_LINE_HEIGHT +
      CAST_BAR_TEXT_GAP +
      CAST_BAR_TITLE_LINE_HEIGHT -
      CAST_BAR_PICTURE_HEIGHT,
  )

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
  // A page under another one keeps what it last learned and asks nothing more.
  return useActiveCast(useIsFocused()) === null ? foot : foot + CAST_BAR_SPACE
}
