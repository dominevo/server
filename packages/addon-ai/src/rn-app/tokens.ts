/**
 * tokens — the scales the screens build their StyleSheets from, typed by the kit's own theme so a scale the kit
 * changes stops compiling instead of drifting. Colours always come from `useKitTheme()`.
 */
import type { ColorTokens, KitTheme, ThemeMode } from '@dominevo/viewer-kit'

export { CONTROL, ICON, SCREEN_GUTTER, TABULAR } from './kit-parts.js'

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

/** The widest a column of the conversation gets: on a computer it sits in the middle. */
export const COLUMN_WIDTH = 720
/** The text of a message, the question and the answer alike. */
export const MESSAGE_TEXT = { fontSize: TYPOGRAPHY.size.lg, lineHeight: SPACING['2xl'] } as const

/** The amber as a word: on a light page `primary` is too pale to be read, and the kit's dark amber takes its place. */
export function accentInk(mode: ThemeMode, colors: ColorTokens): string {
  return mode === 'light' ? colors.warningFill : colors.primary
}
