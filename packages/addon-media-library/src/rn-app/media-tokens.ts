/**
 * media-tokens — the viewer's spacing / radius / type scale, typed by the kit's own theme.
 *
 * The kit exposes these scales on `useKitTheme()`; screens that build a `StyleSheet` once at module
 * level need them as constants, so they are restated here and pinned to the kit's literal types — a
 * scale the kit changes stops compiling instead of drifting. Colours always come from `useKitTheme`.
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

/** The share of the window a long sheet may take: the page it was opened from stays in sight. */
export const LONG_SHEET_SHARE = 0.85

/** Spread into a Text style so digits keep a constant advance width (a ticking clock does not jitter). */
export const TABULAR = { fontVariant: ['tabular-nums'] } as const

/** `#rgb` / `#rrggbb` at an alpha as `rgba(...)`; any other colour is returned unchanged. */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)
  if (m === null) return color
  const digits = m[1] ?? ''
  const hex = digits.length === 3 ? digits.replace(/./g, (c) => c + c) : digits
  const a = Math.min(1, Math.max(0, alpha))
  const r = parseInt(hex.slice(0, 2), 16)
  const g = parseInt(hex.slice(2, 4), 16)
  const b = parseInt(hex.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`
}
