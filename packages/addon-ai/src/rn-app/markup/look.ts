/** look — the sizes the blocks of an answer share. */
import { Platform } from 'react-native'
import { MESSAGE_TEXT, SPACING, TYPOGRAPHY } from '../tokens.js'

/** The text of a cell and of code. */
export const SMALL_TEXT = {
  fontSize: TYPOGRAPHY.size.md,
  lineHeight: SPACING.xl + SPACING.sm,
} as const
/** i18n-ok: font names. */
export const MONO = { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' } as const
export const CODE_TEXT = { ...SMALL_TEXT, ...MONO } as const
export const TITLE_TEXT = {
  fontSize: TYPOGRAPHY.size.xl,
  lineHeight: SPACING['2xl'] + SPACING.sm,
  fontWeight: TYPOGRAPHY.weight.bold,
} as const
export const SUBTITLE_TEXT = { ...MESSAGE_TEXT, fontWeight: TYPOGRAPHY.weight.bold } as const
