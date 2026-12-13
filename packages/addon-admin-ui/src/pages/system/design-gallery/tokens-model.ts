/**
 * The token sets the gallery's Tokens block draws (planning#1208), read from
 * the stylesheet that defines them: the library's theme. A token added there
 * shows up here with no edit.
 */
import themeCss from '@dominevo/ui-library/tailwind/dominevo-theme.css?raw'

export interface ColorToken {
  readonly name: string
  readonly dark: string
  readonly light: string
}

export interface RadiusToken {
  readonly name: string
  readonly value: string
}

export interface TypeToken {
  readonly name: string
  readonly size: string
}

export interface SpacingToken {
  readonly name: string
  readonly rem: string
}

/** The body of the first `<selector> { ... }` block of the stylesheet, or ''. */
function blockOf(css: string, selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  if (start === -1) return ''
  const open = css.indexOf('{', start)
  const close = css.indexOf('\n}', open)
  return close === -1 ? '' : css.slice(open + 1, close)
}

function declarations(block: string, prefix: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>()
  for (const match of block.matchAll(
    new RegExp(`^\\s*--${prefix}-([a-z0-9-]+):\\s*([^;]+);`, 'gm'),
  )) {
    const name = match[1]
    const value = match[2]
    if (name !== undefined && value !== undefined && !found.has(name)) found.set(name, value.trim())
  }
  return found
}

/** Colour tokens: the theme's defaults (dark), then what `.dark` and `.light` override. */
export function parseColorTokens(css: string): readonly ColorToken[] {
  const defaults = new Map<string, string>()
  for (const [name, value] of declarations(css, 'color')) {
    if (!defaults.has(name)) defaults.set(name, value)
  }
  const dark = declarations(blockOf(css, '.dark'), 'color')
  const light = declarations(blockOf(css, '.light'), 'color')
  return [...defaults.entries()].map(([name, base]) => {
    const darkValue = dark.get(name) ?? base
    return { name, dark: darkValue, light: light.get(name) ?? darkValue }
  })
}

export const COLOR_TOKENS: readonly ColorToken[] = parseColorTokens(themeCss)

export const RADIUS_TOKENS: readonly RadiusToken[] = [
  ...declarations(themeCss, 'radius').entries(),
].map(([name, value]) => ({ name, value }))

/** `--text-<name>: <size>` lines of the theme, minus the `--line-height` companions. */
export function parseTypeTokens(css: string): readonly TypeToken[] {
  const found: TypeToken[] = []
  for (const match of css.matchAll(/^\s*--text-([a-z0-9-]+):\s*([^;]+);/gm)) {
    const name = match[1]
    const size = match[2]
    if (name === undefined || size === undefined || name.includes('--')) continue
    found.push({ name, size: size.trim() })
  }
  return found
}

export const TYPE_TOKENS: readonly TypeToken[] = parseTypeTokens(themeCss)

/** Tailwind's spacing scale: the steps layouts use, 0.25rem apiece. */
export const SPACING_TOKENS: readonly SpacingToken[] = [
  { name: '1', rem: '0.25rem' },
  { name: '2', rem: '0.5rem' },
  { name: '3', rem: '0.75rem' },
  { name: '4', rem: '1rem' },
  { name: '6', rem: '1.5rem' },
  { name: '8', rem: '2rem' },
]
