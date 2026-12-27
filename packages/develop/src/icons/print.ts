import type {
  IconElement,
  IconPaintProperty,
  IconStyle,
  IconStyleRule,
  IconTheme,
  ParsedIcon,
} from './types.js'

const PAINT_PROPERTIES: readonly IconPaintProperty[] = ['fill', 'stroke']

function printElement(element: IconElement, prefix = ''): string {
  const attributes = Object.entries(element.attributes)
    .map(([name, value]) => ` ${name}="${value}"`)
    .join('')
  const inner = prefix + element.children.map((child) => printElement(child)).join('')
  return inner === ''
    ? `<${element.name}${attributes}/>`
    : `<${element.name}${attributes}>${inner}</${element.name}>`
}

function printRules(rules: readonly IconStyleRule[]): string {
  return rules
    .map((rule) => {
      const body = Object.entries(rule.paints).map(([property, value]) => `${property}:${value}`)
      return `.${rule.className}{${body.join(';')}}`
    })
    .join('')
}

function printStyle(style: IconStyle): string {
  const dark = printRules(style.dark)
  const css = printRules(style.base) + (dark && `@media (prefers-color-scheme:dark){${dark}}`)
  return css && `<style>${css}</style>`
}

/** The icon as text, printed from the parsed tree: never the bytes that were handed in. */
export function printIcon(icon: ParsedIcon): string {
  return `${printElement(icon.root, printStyle(icon.style))}\n`
}

/** The paint a class rule gives an element in one theme; the last matching rule wins, as in CSS. */
function classPaint(
  style: IconStyle,
  theme: IconTheme,
  classNames: readonly string[],
  property: IconPaintProperty,
): string | undefined {
  const rules = theme === 'dark' ? [...style.base, ...style.dark] : style.base
  return rules.findLast(
    (rule) => classNames.includes(rule.className) && rule.paints[property] !== undefined,
  )?.paints[property]
}

/**
 * The icon as one theme shows it: class paints become attributes and the style
 * block goes. A renderer that ignores `prefers-color-scheme` then still draws it right.
 */
export function resolveIconTheme(icon: ParsedIcon, theme: IconTheme): IconElement {
  const resolve = (element: IconElement): IconElement => {
    const { class: classAttribute, ...attributes } = element.attributes
    const classNames = classAttribute?.split(' ') ?? []
    const paints = PAINT_PROPERTIES.flatMap((property) => {
      const paint = classPaint(icon.style, theme, classNames, property)
      return paint === undefined ? [] : [[property, paint] as const]
    })
    return {
      name: element.name,
      attributes: { ...attributes, ...Object.fromEntries(paints) },
      children: element.children.map(resolve),
    }
  }
  return resolve(icon.root)
}

/** One theme of the icon at a pixel size. */
export function printIconAt(icon: ParsedIcon, theme: IconTheme, size: number): string {
  const root = resolveIconTheme(icon, theme)
  const sized = { ...root.attributes, width: String(size), height: String(size) }
  return printElement({ ...root, attributes: sized })
}
