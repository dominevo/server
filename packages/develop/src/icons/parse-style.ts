import type { IconPaintProperty, IconStyle, IconStyleRule } from './types.js'
import { isFlatPaint } from './allow-list.js'

const RULE = /\s*\.([A-Za-z][\w-]{0,63})\s*\{([^{}]*)\}\s*/y
const DARK_OPEN = /\s*@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/y
const DARK_CLOSE = /\s*\}\s*/y

function isPaintProperty(value: string): value is IconPaintProperty {
  return value === 'fill' || value === 'stroke'
}

function parsePaints(body: string): IconStyleRule['paints'] | null {
  const paints: Partial<Record<IconPaintProperty, string>> = {}
  for (const declaration of body.split(';')) {
    if (declaration.trim() === '') continue
    const [property = '', value = '', ...extra] = declaration.split(':').map((part) => part.trim())
    if (extra.length > 0 || !isPaintProperty(property) || !isFlatPaint(value)) return null
    paints[property] = value
  }
  return paints
}

/**
 * Reads the style block of an icon: `.class{fill|stroke:#hex}` rules and one
 * `@media (prefers-color-scheme:dark)` group of the same. Null for anything else.
 */
export function parseIconStyle(css: string): IconStyle | null {
  let position = 0
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = position
    const match = pattern.exec(css)
    if (match) position = pattern.lastIndex
    return match
  }
  const takeRules = (): IconStyleRule[] | null => {
    const rules: IconStyleRule[] = []
    for (let match = take(RULE); match !== null; match = take(RULE)) {
      const paints = parsePaints(match[2] ?? '')
      if (paints === null) return null
      rules.push({ className: match[1] ?? '', paints })
    }
    return rules
  }

  const base = takeRules()
  if (base === null) return null
  let dark: IconStyleRule[] = []
  if (take(DARK_OPEN)) {
    const rules = takeRules()
    if (rules === null || !take(DARK_CLOSE)) return null
    dark = rules
  }
  return css.slice(position).trim() === '' ? { base, dark } : null
}
