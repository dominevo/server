/**
 * admin-tokens — the viewer's spacing / radius / type scale, typed by the kit's own theme. Screens that
 * build a `StyleSheet` once at module level need the scales as constants, so they are restated here and
 * pinned to the kit's literal types: a scale the kit changes stops compiling instead of drifting.
 * Colours always come from `useKitTheme`.
 */
import type { KitTheme } from '@dominevo/viewer-kit'

export const SPACING: KitTheme['spacing'] = {
  xs: 2,
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
  '2xl': 24,
  '3xl': 32,
}
export const RADIUS: KitTheme['radius'] = { sm: 4, md: 6, lg: 8, xl: 12, pill: 999 }
export const TYPOGRAPHY: KitTheme['typography'] = {
  size: { xs: 11, sm: 12, md: 14, lg: 16 },
  weight: { regular: '500', medium: '600', bold: '700' },
}
/** The page gutter. */
export const SCREEN_GUTTER = SPACING.xl
/** The narrowest a stat tile gets before the row wraps. */
export const TILE_MIN_WIDTH = 140
/** The height of one skeleton block standing in for a card. */
export const SKELETON_BLOCK_HEIGHT = 72
