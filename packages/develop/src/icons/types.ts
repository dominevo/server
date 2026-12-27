/** Shapes of the icon tools (`icon_kit`, `check_icon`, `preview_icons`, `install_icon`). */
import type { ValidationFinding } from '../types.js'

/** `family` is the look of Dominevo's own apps; `brand` is an outside brand, which keeps its own. */
export const ICON_LOOKS = ['family', 'brand'] as const
export type IconLook = (typeof ICON_LOOKS)[number]

export function isIconLook(value: string): value is IconLook {
  return ICON_LOOKS.some((look) => look === value)
}

export const ICON_THEMES = ['light', 'dark'] as const
export type IconTheme = (typeof ICON_THEMES)[number]

/** One element of a parsed icon: only allow-listed names, attributes and values get this far. */
export interface IconElement {
  readonly name: string
  readonly attributes: Readonly<Record<string, string>>
  readonly children: readonly IconElement[]
}

export type IconPaintProperty = 'fill' | 'stroke'

/** `.class{fill:#hex;stroke:#hex}` */
export interface IconStyleRule {
  readonly className: string
  readonly paints: Readonly<Partial<Record<IconPaintProperty, string>>>
}

/** The one `<style>` block an icon may carry: plain class paints, and the dark theme's. */
export interface IconStyle {
  readonly base: readonly IconStyleRule[]
  readonly dark: readonly IconStyleRule[]
}

export interface ParsedIcon {
  readonly root: IconElement
  readonly style: IconStyle
}

export type IconParseResult =
  | { readonly ok: true; readonly icon: ParsedIcon }
  | { readonly ok: false; readonly findings: readonly ValidationFinding[] }

export interface IconCheckResult {
  /** False when there is at least one `error` finding. */
  readonly ok: boolean
  readonly look: IconLook
  readonly findings: readonly ValidationFinding[]
}
