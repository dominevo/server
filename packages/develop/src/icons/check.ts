import type { ValidationFinding } from '../types.js'
import { isHexColour, localReference } from './allow-list.js'
import { contrastRatio, hexToRgb } from './contrast.js'
import { ICON_BACKGROUNDS, ICON_PALETTE, ICON_VIEW_BOX, RING_TILT_DEGREES } from './kit.js'
import { parseIcon, walkIcon } from './parse.js'
import { resolveIconTheme } from './print.js'
import {
  ICON_THEMES,
  type IconCheckResult,
  type IconElement,
  type IconLook,
  type IconTheme,
  type ParsedIcon,
} from './types.js'

/** Orange on the light background is 2.1 to 2.7: the family itself sets this floor. */
export const MIN_COLOUR_CONTRAST = 2
/** One pixel at 40 px. */
export const MIN_STROKE_UNITS = 1.6

const PAINT_ATTRIBUTES = ['fill', 'stroke', 'stop-color'] as const
const PALETTE: ReadonlySet<string> = new Set(Object.values(ICON_PALETTE))
const RING_TILT = new RegExp(`^rotate\\(${RING_TILT_DEGREES}[ ,]`)

function finding(
  level: ValidationFinding['level'],
  code: string,
  message: string,
): ValidationFinding {
  return { level, code, message }
}

/** Every flat colour a tree paints with; `currentColor` is black in an `<img>`. */
function coloursOf(root: IconElement): ReadonlySet<string> {
  const colours = new Set<string>()
  for (const { element } of walkIcon(root)) {
    for (const name of PAINT_ATTRIBUTES) {
      const value = element.attributes[name]
      if (value === undefined) continue
      if (value === 'currentColor') colours.add('#000000')
      else if (isHexColour(value)) colours.add(value.toLowerCase())
    }
  }
  // Nothing painted at all is the SVG default: black.
  return colours.size > 0 ? colours : new Set(['#000000'])
}

/** An outside brand's colour is not ours to change: there it is a warning. */
function checkContrast(
  icon: ParsedIcon,
  theme: IconTheme,
  look: IconLook,
): readonly ValidationFinding[] {
  const background = hexToRgb(ICON_BACKGROUNDS[theme])
  const best = Math.max(
    ...[...coloursOf(resolveIconTheme(icon, theme))].map((colour) =>
      contrastRatio(hexToRgb(colour), background),
    ),
  )
  if (best >= MIN_COLOUR_CONTRAST) return []
  return [
    finding(
      look === 'family' ? 'error' : 'warn',
      `lost-on-${theme}`,
      `no colour stands out on the ${theme} background (best contrast ${best.toFixed(1)}, needed ${MIN_COLOUR_CONTRAST})`,
    ),
  ]
}

function checkFrame({ root }: ParsedIcon): readonly ValidationFinding[] {
  const { viewBox, width = '64', height = '64' } = root.attributes
  if (viewBox === ICON_VIEW_BOX && width === '64' && height === '64') return []
  return [finding('error', 'frame', `a family icon is 64 x 64 with viewBox "${ICON_VIEW_BOX}"`)]
}

function checkPalette(icon: ParsedIcon): readonly ValidationFinding[] {
  const used = new Set(ICON_THEMES.flatMap((t) => [...coloursOf(resolveIconTheme(icon, t))]))
  return [...used]
    .filter((colour) => !PALETTE.has(colour))
    .map((colour) =>
      finding('error', 'colour-outside-family', `${colour} is not in the palette of icon_kit`),
    )
}

function isBodyGradient(element: IconElement): boolean {
  const stops = element.children.map((stop) => stop.attributes['stop-color']?.toLowerCase())
  return (
    element.name === 'linearGradient' &&
    stops.length === 2 &&
    stops[0] === ICON_PALETTE.orangeLight &&
    stops[1] === ICON_PALETTE.orange
  )
}

function checkBody({ root }: ParsedIcon): readonly ValidationFinding[] {
  const nodes = [...walkIcon(root)]
  const gradients = new Set(
    nodes.filter(({ element }) => isBodyGradient(element)).map((n) => n.element.attributes['id']),
  )
  const painted = nodes.some(({ element }) =>
    gradients.has(localReference(element.attributes['fill'] ?? '') ?? undefined),
  )
  if (gradients.size > 0 && painted) return []
  return [
    finding(
      'error',
      'no-body-gradient',
      `no shape is filled with the orange gradient (${ICON_PALETTE.orangeLight} to ${ICON_PALETTE.orange})`,
    ),
  ]
}

/** Stone is nearly invisible on dark unless the style block lightens it. */
function checkDarkTheme(icon: ParsedIcon): readonly ValidationFinding[] {
  if (!coloursOf(resolveIconTheme(icon, 'dark')).has(ICON_PALETTE.stoneOnLight)) return []
  return [
    finding(
      'error',
      'no-dark-theme',
      `a part stays ${ICON_PALETTE.stoneOnLight} on dark: give it class "o" (stroke) or "of" (fill) and add the style block of icon_kit`,
    ),
  ]
}

function checkRing({ root }: ParsedIcon): readonly ValidationFinding[] {
  const halves = [...walkIcon(root)].filter(
    ({ element, ancestors }) =>
      element.name === 'ellipse' &&
      [element, ...ancestors].some((e) => RING_TILT.test(e.attributes['transform'] ?? '')),
  )
  if (halves.length === 0) {
    return [
      finding(
        'warn',
        'no-ring',
        'no tilted ring: most of the family has one; leave it out only when the body reads without it',
      ),
    ]
  }
  if (halves.some(({ element }) => element.attributes['clip-path'] !== undefined)) return []
  return [
    finding(
      'warn',
      'ring-behind-only',
      'the ring never passes in front of the body: add ringFront',
    ),
  ]
}

function checkLabel({ root }: ParsedIcon): readonly ValidationFinding[] {
  if (root.attributes['aria-label'] !== undefined) return []
  return [finding('warn', 'no-label', 'no aria-label: name the icon in English')]
}

/** The scale an element's own transforms and a nested frame put on it. */
function scaleOf(element: IconElement, isRoot: boolean): number {
  const factors = [...(element.attributes['transform'] ?? '').matchAll(/scale\(\s*([\d.]+)/g)]
  const transform = factors.reduce((total, match) => total * Number(match[1]), 1)
  if (isRoot || element.name !== 'svg') return transform
  const inner = Number(element.attributes['viewBox']?.trim().split(/[\s,]+/)[2])
  const outer = Number(element.attributes['width'])
  return inner > 0 && outer > 0 ? (transform * outer) / inner : transform
}

function checkStrokes({ root }: ParsedIcon): readonly ValidationFinding[] {
  const unitsPerFrame = 64 / Number(root.attributes['viewBox']?.trim().split(/[\s,]+/)[2])
  const thin = [...walkIcon(root)].some(({ element, ancestors }) => {
    const width = element.attributes['stroke-width']
    if (width === undefined) return false
    const scale = [...ancestors, element].reduce((s, e) => s * scaleOf(e, e === root), 1)
    return Number(width) * scale * unitsPerFrame < MIN_STROKE_UNITS
  })
  if (!thin) return []
  return [
    finding('warn', 'thin-stroke', `a line is under ${MIN_STROKE_UNITS} units: it fades at 40 px`),
  ]
}

/** A gradient fitted to the shape's box paints nothing on a line whose box has no width or no height. */
function checkLineGradients({ root }: ParsedIcon): readonly ValidationFinding[] {
  const elements = [...walkIcon(root)].map(({ element }) => element)
  const fitted = new Set(
    elements
      .filter(
        (e) => e.name.endsWith('Gradient') && e.attributes['gradientUnits'] !== 'userSpaceOnUse',
      )
      .map((e) => e.attributes['id']),
  )
  const onLine = elements.some((e) => {
    const gradient = localReference(e.attributes['stroke'] ?? '')
    return gradient !== null && fitted.has(gradient) && !localReference(e.attributes['fill'] ?? '')
  })
  if (!onLine) return []
  return [
    finding(
      'warn',
      'gradient-on-line',
      'a line is painted with a gradient fitted to its own box: a straight one is not drawn at all. Use sharedGradient (severalParts)',
    ),
  ]
}

/** The checks that need no renderer. `parseIcon` has already accepted the content. */
export function checkParsedIcon(icon: ParsedIcon, look: IconLook): IconCheckResult {
  const findings = [
    ...ICON_THEMES.flatMap((theme) => checkContrast(icon, theme, look)),
    ...checkStrokes(icon),
    ...checkLineGradients(icon),
    ...checkLabel(icon),
    ...(look === 'family'
      ? [
          ...checkFrame(icon),
          ...checkPalette(icon),
          ...checkBody(icon),
          ...checkDarkTheme(icon),
          ...checkRing(icon),
        ]
      : []),
  ]
  return { ok: findings.every((f) => f.level !== 'error'), look, findings }
}

/**
 * Checks an untrusted SVG: first what may be in an icon at all (both looks),
 * then contrast and size, then the family's rules (`look: 'family'`).
 */
export function checkIcon(svg: string, look: IconLook = 'family'): IconCheckResult {
  const parsed = parseIcon(svg)
  if (!parsed.ok) return { ok: false, look, findings: parsed.findings }
  return checkParsedIcon(parsed.icon, look)
}
