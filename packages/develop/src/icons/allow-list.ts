/**
 * What an icon may contain. An SVG handed to these tools is untrusted: a name
 * or a value that is not listed here is refused, never cleaned up.
 */

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

/** `style` is absent: the parser reads the one style block on its own path. */
export const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set([
  'svg',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
])

type ValueRule = (value: string) => boolean

const NUMBER = /^[+-]?(?:\d{1,5}(?:\.\d{1,6})?|\.\d{1,6})$/
const HEX_COLOUR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const LOCAL_REFERENCE = /^url\(#([A-Za-z][\w-]{0,63})\)$/
const IDENTIFIER = /^[A-Za-z][\w-]{0,63}$/
const CLASS_LIST = /^[A-Za-z][\w-]{0,63}(?: [A-Za-z][\w-]{0,63}){0,3}$/
/** One short plain name. It also ends up in the sheet, so no markup characters. */
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N} .,'()-]{0,59}$/u
const PATH_DATA = /^[MmZzLlHhVvCcSsQqTtAa\d\s,.+-]+$/
const NUMBER_LIST = /^[\d\s,.+-]+$/
const TRANSFORM_FUNCTION = /(?:translate|scale|rotate|matrix|skewX|skewY)\s*\(([^()]*)\)/g

const isNumber: ValueRule = (v) => NUMBER.test(v)
const isRatio: ValueRule = (v) => NUMBER.test(v.endsWith('%') ? v.slice(0, -1) : v)
const isNumberList: ValueRule = (v) => NUMBER_LIST.test(v)
const isIdentifier: ValueRule = (v) => IDENTIFIER.test(v)
const oneOf =
  (...values: readonly string[]): ValueRule =>
  (v) =>
    values.includes(v)

export function isIconLabel(value: string): boolean {
  return LABEL.test(value)
}

export function isHexColour(value: string): boolean {
  return HEX_COLOUR.test(value)
}

/** The id a `url(#id)` value names, or null for any other value. */
export function localReference(value: string): string | null {
  return LOCAL_REFERENCE.exec(value)?.[1] ?? null
}

/** `none`, `currentColor` or a hex colour. */
export function isFlatPaint(value: string): boolean {
  return value === 'none' || value === 'currentColor' || isHexColour(value)
}

const isPaint: ValueRule = (v) => isFlatPaint(v) || localReference(v) !== null

const isTransform: ValueRule = (v) => {
  const calls = [...v.matchAll(TRANSFORM_FUNCTION)]
  const rest = v.replace(TRANSFORM_FUNCTION, '')
  return calls.length > 0 && /^[\s,]*$/.test(rest) && calls.every((c) => isNumberList(c[1] ?? ''))
}

const isViewBox: ValueRule = (v) => {
  const parts = v.trim().split(/[\s,]+/)
  return parts.length === 4 && parts.every(isNumber)
}

const ATTRIBUTE_RULES: ReadonlyMap<string, ValueRule> = new Map<string, ValueRule>([
  ['xmlns', oneOf(SVG_NAMESPACE)],
  ['viewBox', isViewBox],
  ['role', oneOf('img')],
  ['aria-label', isIconLabel],
  ['id', isIdentifier],
  ['class', (v) => CLASS_LIST.test(v)],
  ['fill', isPaint],
  ['stroke', isPaint],
  ['stop-color', (v) => isHexColour(v)],
  ['clip-path', (v) => localReference(v) !== null],
  ['transform', isTransform],
  ['gradientTransform', isTransform],
  ['gradientUnits', oneOf('userSpaceOnUse', 'objectBoundingBox')],
  ['stroke-linecap', oneOf('butt', 'round', 'square')],
  ['stroke-linejoin', oneOf('miter', 'round', 'bevel')],
  ['fill-rule', oneOf('nonzero', 'evenodd')],
  ['clip-rule', oneOf('nonzero', 'evenodd')],
  ['d', (v) => PATH_DATA.test(v)],
  ['points', isNumberList],
  ...['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'stroke-width'].map(
    (name): [string, ValueRule] => [name, isNumber],
  ),
  ...['opacity', 'fill-opacity', 'stroke-opacity', 'stroke-miterlimit'].map(
    (name): [string, ValueRule] => [name, isNumber],
  ),
  ...['x1', 'y1', 'x2', 'y2', 'fx', 'fy', 'offset', 'stop-opacity'].map(
    (name): [string, ValueRule] => [name, isRatio],
  ),
])

export function isAllowedAttribute(name: string): boolean {
  return ATTRIBUTE_RULES.has(name)
}

export function isAllowedValue(name: string, value: string): boolean {
  return ATTRIBUTE_RULES.get(name)?.(value) ?? false
}
