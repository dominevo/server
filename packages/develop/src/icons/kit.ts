/**
 * The pieces of the Dominevo app icon family, in one place. The published icon
 * files were each drawn with their own copy; a new icon takes them from here.
 */
import { ICON_THEMES, type IconTheme } from './types.js'
import { isIconLabel, SVG_NAMESPACE } from './allow-list.js'
import { FAMILY_ICONS, readFamilyIcon, type FamilyIconInfo } from './family.js'

export const ICON_VIEW_BOX = '0 0 64 64'

export const ICON_PALETTE = {
  /** Body gradient, top. Also the dot. */
  orangeLight: '#f59e42',
  /** Body gradient, bottom. Also the outline of a light part. */
  orange: '#e67e22',
  /** Soft accent on a second orange part. */
  orangeSoft: '#fbbf6b',
  /** Details on the body, and a light part. */
  paper: '#fafaf9',
  /** Holes in the body and the outline of the dot. Never on its own: it is lost on dark. */
  ink: '#292524',
  /** Ring and secondary parts on a light background. */
  stoneOnLight: '#57534e',
  /** The same parts on a dark background. */
  stoneOnDark: '#a8a29e',
} as const

/** The app shell's own backgrounds, the ones an icon is judged on. */
export const ICON_BACKGROUNDS: Readonly<Record<IconTheme, string>> = {
  light: '#fafaf9',
  dark: '#0c0a09',
}

/** The pixel sizes a sheet shows: the app list, and the small one an icon must survive. */
export const ICON_SIZES = [112, 40] as const

export const RING_TILT_DEGREES = -14

export interface RingGeometry {
  /** Vertical centre of the ring: where it crosses the body. */
  readonly cy: number
  readonly rx: number
  readonly ry: number
}

export const DEFAULT_RING: RingGeometry = { cy: 44, rx: 27, ry: 7.8 }

const CENTRE = 32
const round = (value: number): number => Math.round(value * 100) / 100

export function styleBlock(): string {
  const { stoneOnLight, stoneOnDark } = ICON_PALETTE
  const rules = (colour: string): string => `.o{stroke:${colour}}.of{fill:${colour}}`
  return `<style>${rules(stoneOnLight)}@media (prefers-color-scheme:dark){${rules(stoneOnDark)}}</style>`
}

function gradientStops(): string {
  return `<stop offset="0" stop-color="${ICON_PALETTE.orangeLight}"/><stop offset="1" stop-color="${ICON_PALETTE.orange}"/>`
}

/** For a body that is one shape: the gradient fits the shape's own box. */
export function bodyGradient(): string {
  return `<linearGradient id="dg" x1="0.2" y1="0" x2="0.8" y2="1">${gradientStops()}</linearGradient>`
}

/** For a body made of several parts: one gradient runs across all of them. */
export function sharedGradient(): string {
  return `<linearGradient id="dg" gradientUnits="userSpaceOnUse" x1="20" y1="9" x2="44" y2="49">${gradientStops()}</linearGradient>`
}

function ringEllipse(ring: RingGeometry, extra: string): string {
  return `<ellipse cx="${CENTRE}" cy="${ring.cy}" rx="${ring.rx}" ry="${ring.ry}" class="o" stroke="${ICON_PALETTE.stoneOnLight}" stroke-width="3.4" ${extra}/>`
}

/** Drawn BEFORE the body: the whole ring, whose far half the body then covers. */
export function ringBack(ring: RingGeometry = DEFAULT_RING): string {
  return ringEllipse(ring, `transform="rotate(${RING_TILT_DEGREES} ${CENTRE} ${ring.cy})"`)
}

/** Drawn AFTER the body: the near half only, so the ring passes in front. */
export function ringFront(ring: RingGeometry = DEFAULT_RING): string {
  return `<clipPath id="front"><rect x="0" y="${ring.cy}" width="64" height="40"/></clipPath><g transform="rotate(${RING_TILT_DEGREES} ${CENTRE} ${ring.cy})">${ringEllipse(ring, 'clip-path="url(#front)"')}</g>`
}

/** Drawn last: the dot sits on the ring's right end. */
export function ringDot(ring: RingGeometry = DEFAULT_RING): string {
  const tilt = (RING_TILT_DEGREES * Math.PI) / 180
  const cx = round(CENTRE + ring.rx * Math.cos(tilt))
  const cy = round(ring.cy + ring.rx * Math.sin(tilt))
  return `<circle cx="${cx}" cy="${cy}" r="4.6" fill="${ICON_PALETTE.orangeLight}" stroke="${ICON_PALETTE.ink}" stroke-width="2"/>`
}

/** One soft stroke near the top left of the body. An example: draw it along the body's own edge. */
export function highlight(): string {
  return `<path d="M17 14.5 H24" stroke="${ICON_PALETTE.paper}" stroke-opacity=".5" stroke-width="2.2" stroke-linecap="round"/>`
}

export interface AssembleIconOptions {
  /** The icon's name in English, read by screen readers. */
  readonly label: string
  /** The body and its details: elements in the 64 x 64 space, painted with `url(#dg)`. */
  readonly body: string
  readonly ring?: RingGeometry
  /** True when the body is several parts that share one gradient. */
  readonly severalParts?: boolean
}

/** The body inside the family's frame. The result is still untrusted: check it. */
export function assembleIcon(options: AssembleIconOptions): string {
  if (!isIconLabel(options.label)) {
    throw new Error("label must be a short plain name (letters, digits, spaces, .,'()-)")
  }
  const ring = options.ring ?? DEFAULT_RING
  return [
    `<svg xmlns="${SVG_NAMESPACE}" width="64" height="64" viewBox="${ICON_VIEW_BOX}" fill="none" role="img" aria-label="${options.label}">`,
    styleBlock(),
    `<defs>${options.severalParts === true ? sharedGradient() : bodyGradient()}</defs>`,
    '<g transform="translate(32 32) scale(.94) translate(-32 -31)">',
    ringBack(ring),
    options.body,
    ringFront(ring),
    ringDot(ring),
    '</g></svg>',
  ].join('')
}

/** Where the caller's own drawing goes in the skeleton of `icon_kit`. */
export const BODY_PLACEHOLDER = '{{BODY}}'

export const ICON_RULES: readonly string[] = [
  'viewBox 0 0 64 64, width and height 64. Everything inside the frame, nothing touching its edge.',
  'One idea, one body: a single recognisable object, filled with the orange gradient. A body of several parts, or with a part that is only a line, shares one gradient (severalParts, sharedGradient).',
  'A tilted stone ring crosses the lower part of the body, behind it and in front of it, with the dot on its right end. A badge may take the place of the dot. A body that already reads as an app without the ring (a calendar page, a speech bubble) may leave the ring out.',
  'Details on the body are light (paper) and few: two or three strokes or shapes.',
  'Only the palette. Ink is for holes in the body and the outline of the dot, never on its own.',
  'Everything in stone uses the classes o (stroke) and of (fill), so the dark theme lightens it.',
  'Readable at 40 px: no line under 1.6 units, no gap you would lose.',
  'No text, no letters, no picture, no script, no reference outside the file.',
  'These are the rules for Dominevo apps. An addon for an outside brand keeps that brand’s own mark (look: brand).',
]

export interface IconKit {
  readonly viewBox: string
  readonly palette: typeof ICON_PALETTE
  readonly backgrounds: typeof ICON_BACKGROUNDS
  readonly themes: typeof ICON_THEMES
  readonly sizes: typeof ICON_SIZES
  readonly rules: readonly string[]
  readonly ring: RingGeometry
  readonly pieces: Readonly<Record<string, string>>
  /** A complete icon with `{{BODY}}` where the drawing goes. */
  readonly skeleton: string
  readonly family: readonly FamilyIconInfo[]
  /** The SVG of the family icons that were asked for. */
  readonly examples: readonly { readonly id: string; readonly svg: string }[]
}

export interface IconKitOptions {
  readonly ring?: Partial<RingGeometry>
  /** The body is several parts: the skeleton carries one gradient across all of them. */
  readonly severalParts?: boolean
  /** Ids of family icons to return in full. Default: the dashboards icon. */
  readonly examples?: readonly string[]
}

export function iconKit(options: IconKitOptions = {}): IconKit {
  const ring = { ...DEFAULT_RING, ...options.ring }
  return {
    viewBox: ICON_VIEW_BOX,
    palette: ICON_PALETTE,
    backgrounds: ICON_BACKGROUNDS,
    themes: ICON_THEMES,
    sizes: ICON_SIZES,
    rules: ICON_RULES,
    ring,
    pieces: {
      style: styleBlock(),
      bodyGradient: bodyGradient(),
      sharedGradient: sharedGradient(),
      ringBack: ringBack(ring),
      ringFront: ringFront(ring),
      ringDot: ringDot(ring),
      highlight: highlight(),
    },
    skeleton: assembleIcon({
      label: 'App name',
      body: BODY_PLACEHOLDER,
      ring,
      severalParts: options.severalParts === true,
    }),
    family: FAMILY_ICONS,
    examples: (options.examples ?? ['dashboards']).map((id) => ({ id, svg: readFamilyIcon(id) })),
  }
}
