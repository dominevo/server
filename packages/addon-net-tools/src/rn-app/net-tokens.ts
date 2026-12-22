/**
 * net-tokens — the viewer's spacing / radius / type scale, typed by the kit's own theme. Screens that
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
  size: { xs: 11, sm: 12, md: 14, lg: 16, xl: 20, xxl: 26, xxxl: 30 },
  weight: { regular: '500', medium: '600', bold: '700' },
}
/** The page gutter. */
export const SCREEN_GUTTER = SPACING.xl

/** Control and icon sizes (the viewer's own). */
export const CONTROL = { sm: 28, md: 34, lg: 44 } as const
export const ICON = { sm: 14, md: 16, lg: 18 } as const
export function controlHitSlop(size: number): {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
} {
  const pad = Math.max(0, Math.ceil((44 - size) / 2))
  return { top: pad, bottom: pad, left: pad, right: pad }
}
