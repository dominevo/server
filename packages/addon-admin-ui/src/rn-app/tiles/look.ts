/** The colours and the radius of the tiles, from the viewer's theme only. */
import { type ColorTokens, type KitTheme, useKitTheme } from '@dominevo/viewer-kit'
import type { TileTone } from './types'

export interface ToneLook {
  /** Behind the glyph, or filling the whole tile. */
  readonly fill: string
  /** How much of `fill` is seen: a tint of the colour on the tile. */
  readonly strength: number
  /** The glyph on it. */
  readonly ink: string
}

export function toneLook(colors: ColorTokens, tone: TileTone): ToneLook {
  const tint = (color: string): ToneLook => ({ fill: color, strength: 0.24, ink: color })
  switch (tone) {
    case 'accent':
      return { fill: colors.primaryFill, strength: 1, ink: colors.primaryOn }
    case 'accentDim':
      return { fill: colors.primaryFill, strength: 0.68, ink: colors.primaryOn }
    case 'warning':
      return { fill: colors.warningFill, strength: 1, ink: colors.warningOn }
    case 'success':
      return tint(colors.success)
    case 'info':
      return tint(colors.info)
    case 'heat':
      return tint(colors.heat)
    case 'danger':
      return tint(colors.danger)
    case 'neutral':
      return { fill: colors.surfaceHover, strength: 1, ink: colors.foregroundMuted }
  }
}

export interface WarnLook {
  readonly fill: string
  /** How much of `fill` is seen on the tile. */
  readonly strength: number
  readonly ink: string
  readonly quiet: string
}

/** A tile that asks to be seen: filled in dark, a soft tint under dark words in light. */
export function warnLook({ colors, mode }: Pick<KitTheme, 'colors' | 'mode'>): WarnLook {
  return mode === 'light'
    ? { fill: colors.warning, strength: 0.24, ink: colors.foreground, quiet: colors.foreground }
    : { fill: colors.warningFill, strength: 1, ink: colors.warningOn, quiet: colors.warningOn }
}

export interface TileLook extends KitTheme {
  readonly tileColor: string
  readonly pageColor: string
  readonly tileRadius: number
}

/** A tile is one step above its page: in light the page is the grey one and the tile the white one. */
export function useTileLook(): TileLook {
  const theme = useKitTheme()
  const { colors, radius, mode } = theme
  return {
    ...theme,
    tileColor: colors.backgroundElevated,
    pageColor: mode === 'light' ? colors.surface : colors.background,
    tileRadius: radius.tile ?? radius.xl,
  }
}
