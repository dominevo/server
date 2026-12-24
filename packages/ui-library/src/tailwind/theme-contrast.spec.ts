import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * WCAG contrast of the theme tokens, read from the CSS itself so a token edit
 * that drops text below AA fails here and not on an operator's screen.
 * Text: >= 4.5:1 on background, surface and surface-hover. Form borders
 * (`border-strong`): >= 3:1 on background and surface (non-text contrast).
 */

// vitest runs with the package as cwd (`import.meta.url` is not a file URL under jsdom).
const CSS = readFileSync(resolve(process.cwd(), 'src/tailwind/dominevo-theme.css'), 'utf8')

type Tokens = Readonly<Record<string, string>>

/** The declarations of the first top-level block whose selector starts with `selector`. */
function block(selector: string): Tokens {
  const start = CSS.indexOf(`\n${selector} {`)
  const from = start === -1 ? CSS.indexOf(`${selector} {`) : start + 1
  if (from === -1) throw new Error(`theme block not found: ${selector}`)
  const open = CSS.indexOf('{', from)
  let depth = 0
  let end = open
  for (let i = open; i < CSS.length; i += 1) {
    if (CSS[i] === '{') depth += 1
    if (CSS[i] === '}') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  const out: Record<string, string> = {}
  for (const m of CSS.slice(open + 1, end).matchAll(
    /--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g,
  )) {
    const [, name, value] = m
    if (name !== undefined && value !== undefined) out[name] = value.toLowerCase()
  }
  return out
}

function channel(hex: string, at: number): number {
  const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

const THEMES: ReadonlyArray<readonly [string, Tokens]> = [
  ['dark (@theme default)', block('@theme')],
  ['dark (.dark)', block('.dark')],
  ['light (.light)', block('.light')],
]

const BACKGROUNDS = ['background', 'surface', 'surface-hover'] as const
const TEXT = ['foreground', 'foreground-muted', 'foreground-subtle'] as const

describe('the light primary (planning#1422)', () => {
  it('is the lighter orange with a dark ink, on a fill and on a plain surface', () => {
    const light = block('.light')
    expect(light['primary-fill']).toBe('#e67e22')
    expect(light['primary-on']).toBe('#0c0a09')
    expect(light['primary-foreground']).toBe('#0c0a09')
    expect(light['primary-text']).toBe('#c2410c')
  })
})

describe.each(THEMES)('theme contrast: %s', (_name, t) => {
  const get = (token: string): string => {
    const v = t[token]
    if (v === undefined) throw new Error(`token --color-${token} is not declared in this theme`)
    return v
  }

  for (const fg of TEXT) {
    for (const bg of BACKGROUNDS) {
      it(`${fg} on ${bg} is at least 4.5:1`, () => {
        expect(ratio(get(fg), get(bg))).toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  // Controls sit on the page and on cards; a hovered row never carries an input border.
  for (const bg of ['background', 'surface'] as const) {
    it(`border-strong on ${bg} is at least 3:1`, () => {
      expect(ratio(get('border-strong'), get(bg))).toBeGreaterThanOrEqual(3)
    })
  }

  for (const name of ['primary-text', 'success', 'warning', 'danger', 'info', 'heat'] as const) {
    it(`${name} as text on surface is at least 4.5:1`, () => {
      expect(ratio(get(name), get('surface'))).toBeGreaterThanOrEqual(4.5)
    })
  }

  // The ink on every solid surface: the fills, and the plain tokens that carry text.
  for (const [ink, fill] of [
    ['primary-on', 'primary-fill'],
    ['primary-foreground', 'primary'],
    ['danger-on', 'danger'],
    ['warning-on', 'warning'],
    ['success-on', 'success'],
    ['info-on', 'info'],
  ] as const) {
    it(`${ink} on ${fill} is at least 4.5:1`, () => {
      expect(ratio(get(ink), get(fill))).toBeGreaterThanOrEqual(4.5)
    })
  }

  it('heat-on, the ink on a heat fill, is at least 4.5:1', () => {
    expect(ratio(get('heat-on'), get('heat-fill'))).toBeGreaterThanOrEqual(4.5)
  })
})
