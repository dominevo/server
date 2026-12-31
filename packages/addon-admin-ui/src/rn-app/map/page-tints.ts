/** The background presets of a page as two tokens of the viewer's theme, top to bottom. Pure. */
import type { DashboardBackground } from '@dominevo/types/client'
import type { ColorTokens } from '@dominevo/viewer-kit'

export type TintToken = Extract<
  keyof ColorTokens,
  'background' | 'foregroundMuted' | 'primary' | 'info' | 'success' | 'warning' | 'heat'
>

/** `background` as the second one: the tint fades into the plain page. */
export const PAGE_TINTS: Readonly<Record<DashboardBackground, readonly [TintToken, TintToken]>> = {
  mist: ['info', 'background'],
  dawn: ['heat', 'primary'],
  dusk: ['primary', 'background'],
  meadow: ['success', 'info'],
  slate: ['foregroundMuted', 'background'],
  sand: ['warning', 'foregroundMuted'],
}

/** How much of the two is seen over the page: low enough for the words that lie on it. */
export const TINT_STRENGTH = { dark: 0.2, light: 0.18 } as const
