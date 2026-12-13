import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildFigmaTokens, findViewerTokens, type TokenDoc } from '../ui/lib/figma-tokens.js'
import { blockAfter, declarationsIn, THEME_CSS } from '../ui/lib/ui-catalogue.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

const CSS = `
@theme {
  --text-body: 0.8125rem;
  --text-xs--line-height: 1.25rem;
  --color-primary: #f59e42;
  --color-surface-hover: #292524;
  --color-web-only: #111111;
  --color-tag-a: var(--color-primary);
  --radius-md: 6px;
  --radius-xl: 12px;
  --spacing-gutter: 16px;
  --shadow-card: 0 1px 2px #00000033;
  --font-sans: Inter, sans-serif;
}
.light {
  --color-primary: #e67e22;
}
`

const VIEWER = `
export interface ColorTokens { primary: string }
const dark: ColorTokens = {
  primary: '#f59e42',
  surfaceHover: '#292524',
  live: '#ff0000',
}
const light: ColorTokens = {
  primary: '#e67e22',
  surfaceHover: '#e7e5e4',
  live: '#cc0000',
}
export const RADIUS = { sm: 4, md: 6, pill: 999 } as const
export const SPACING = { xs: 2, '2xl': 24 } as const
export const TYPOGRAPHY = {
  size: { xs: 11, sm: 12 },
  weight: { regular: '500', bold: '700' },
} as const
`

describe('buildFigmaTokens: web', () => {
  const doc = buildFigmaTokens(CSS, VIEWER, null)

  it('gives a light/dark pair both modes', () => {
    const t = doc.web['color']?.['primary']
    expect(t?.$type).toBe('color')
    expect(t?.$value).toBe('#f59e42')
    expect(t?.$extensions.mode).toEqual({ dark: '#f59e42', light: '#e67e22' })
  })

  it('repeats the dark value as light when the light theme does not override', () => {
    expect(doc.web['color']?.['web-only']?.$extensions.mode).toEqual({
      dark: '#111111',
      light: '#111111',
    })
  })

  it('turns var() into a token alias', () => {
    expect(doc.web['color']?.['tag-a']?.$value).toBe('{web.color.primary}')
  })

  it('types radius, spacing, typography, shadow and font under the code names', () => {
    expect(doc.web['radius']?.['md']).toMatchObject({ $type: 'dimension', $value: '6px' })
    expect(doc.web['spacing']?.['gutter']).toMatchObject({ $type: 'dimension', $value: '16px' })
    expect(doc.web['text']?.['body']).toMatchObject({ $type: 'dimension' })
    expect(doc.web['text']?.['xs--line-height']).toMatchObject({ $type: 'dimension' })
    expect(doc.web['shadow']?.['card']?.$type).toBe('shadow')
    expect(doc.web['font']?.['sans']?.$type).toBe('fontFamily')
  })
})

describe('buildFigmaTokens: mobile and shared', () => {
  const doc = buildFigmaTokens(CSS, VIEWER, null)

  it('reads the viewer colours with both modes under the viewer key', () => {
    expect(doc.mobile['color']?.['surfaceHover']?.$extensions.mode).toEqual({
      dark: '#292524',
      light: '#e7e5e4',
    })
    expect(doc.mobile['color']?.['live']?.$value).toBe('#ff0000')
  })

  it('reads radius, spacing and typography as px / weights', () => {
    expect(doc.mobile['radius']?.['pill']?.$value).toBe('999px')
    expect(doc.mobile['spacing']?.['2xl']?.$value).toBe('24px')
    expect(doc.mobile['text']?.['xs']?.$value).toBe('11px')
    expect(doc.mobile['font-weight']?.['bold']).toMatchObject({
      $type: 'fontWeight',
      $value: '700',
    })
  })

  it('aliases a role present on both sides, and only those', () => {
    const s = doc.shared
    expect(s['color']?.['primary']?.$value).toBe('{web.color.primary}')
    expect(s['color']?.['primary']?.$extensions.twin).toBe('{mobile.color.primary}')
    expect(s['color']?.['surface-hover']?.$extensions.twin).toBe('{mobile.color.surfaceHover}')
    expect(s['color']?.['web-only']).toBeUndefined()
    expect(s['color']?.['live']).toBeUndefined()
    expect(s['radius']?.['md']?.$extensions.twin).toBe('{mobile.radius.md}')
    expect(s['radius']?.['xl']).toBeUndefined()
  })

  it('carries the committed mobile section when the viewer cannot be found', () => {
    const carried: TokenDoc = buildFigmaTokens(CSS, VIEWER, null)
    const again = buildFigmaTokens(CSS, null, carried)
    expect(again.mobile).toEqual(carried.mobile)
    expect(again.shared).toEqual(carried.shared)
  })
})

describe('the real sources', () => {
  const css = fs.readFileSync(path.join(ROOT, THEME_CSS), 'utf8')
  const viewerFile = findViewerTokens(ROOT)

  it('carries every web @theme token by its code name', () => {
    const doc = buildFigmaTokens(css, null, null)
    const source = [...declarationsIn(blockAfter(css, /@theme\s*\{/)).keys()]
    expect(source.length).toBeGreaterThan(50)
    const flat = new Set<string>()
    for (const [group, members] of Object.entries(doc.web)) {
      for (const name of Object.keys(members)) flat.add(`${group}-${name}`)
    }
    for (const key of source) expect(flat.has(key), key).toBe(true)
  })

  it.skipIf(viewerFile === null)('carries every viewer ColorTokens key, both modes', () => {
    const src = fs.readFileSync(viewerFile ?? '', 'utf8')
    const doc = buildFigmaTokens(css, src, null)
    const keys = [...src.matchAll(/^ {2}(\w+): string$/gm)].map((m) => m[1])
    expect(keys.length).toBeGreaterThan(30)
    for (const k of keys) expect(doc.mobile['color']?.[k]?.$extensions.mode.light, k).toBeTruthy()
  })
})
