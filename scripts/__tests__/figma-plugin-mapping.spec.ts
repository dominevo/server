import { describe, expect, it } from 'vitest'
import { buildFigmaTokens } from '../ui/lib/figma-tokens.js'
import {
  effectStyleDefs,
  isTokenDocument,
  parseColor,
  parseLength,
  parseShadow,
  textStyleDefs,
  variableDefs,
  type TokenDocument,
} from '../../tools/figma-plugin/mapping.js'

const CSS = `
@theme {
  --text-body: 0.8125rem;
  --text-body--line-height: 1.25rem;
  --color-primary: #f59e42;
  --color-scrim: #00000099;
  --color-tag-a: var(--color-primary);
  --radius-md: 6px;
  --shadow-card: 0 1px 2px 0 #00000033, 0 4px 8px #00000022;
}
.light { --color-primary: #e67e22; }
`
const VIEWER = `
const dark: ColorTokens = {
  primary: '#f59e42',
}
const light: ColorTokens = {
  primary: '#e67e22',
}
export const RADIUS = { md: 6 } as const
export const SPACING = { xs: 2 } as const
export const CONTROL = { sm: 28 } as const
export const ICON = { sm: 14 } as const
export const TYPOGRAPHY = { size: { xs: 11 }, weight: { bold: '700' } } as const
`
const doc: TokenDocument = buildFigmaTokens(CSS, VIEWER, null)

describe('variableDefs', () => {
  const defs = variableDefs(doc)
  const find = (collection: string, name: string) =>
    defs.find((d) => d.collection === collection && d.name === name)

  it('puts a light/dark pair in its library collection under both modes', () => {
    const v = find('web', 'color/primary')
    expect(v?.resolvedType).toBe('COLOR')
    expect(v?.values.dark).toEqual({ kind: 'color', value: parseColor('#f59e42') })
    expect(v?.values.light).toEqual({ kind: 'color', value: parseColor('#e67e22') })
  })
  it('maps lengths to numbers and aliases to collection references', () => {
    expect(find('web', 'radius/md')?.values.dark).toEqual({ kind: 'number', value: 6 })
    expect(find('web', 'color/tag-a')?.values.dark).toEqual({
      kind: 'alias',
      value: { collection: 'web', name: 'color/primary' },
    })
    expect(find('shared', 'color/primary')?.values.light).toEqual({
      kind: 'alias',
      value: { collection: 'web', name: 'color/primary' },
    })
  })
  it('covers the mobile library and font weights', () => {
    expect(find('mobile', 'color/primary')).toBeDefined()
    expect(find('mobile', 'font-weight/bold')?.values.dark).toEqual({ kind: 'number', value: 700 })
  })
  it('creates no variable for a shadow', () => {
    expect(defs.some((d) => d.name.startsWith('shadow/'))).toBe(false)
  })
  it('is keyed by collection and name, unique, so a re-run updates rather than duplicates', () => {
    const keys = defs.map((d) => `${d.collection}:${d.name}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(variableDefs(doc)).toEqual(defs)
  })
})

describe('styles', () => {
  it('makes a text style per size, with its line height', () => {
    expect(textStyleDefs(doc)).toContainEqual({
      name: 'web/text/body',
      fontSize: 13,
      lineHeight: 20,
    })
    expect(textStyleDefs(doc)).toContainEqual({
      name: 'mobile/text/xs',
      fontSize: 11,
      lineHeight: null,
    })
  })
  it('makes an effect style with every layer of a shadow', () => {
    const s = effectStyleDefs(doc).find((e) => e.name === 'web/shadow/card')
    expect(s?.shadows).toHaveLength(2)
    expect(s?.shadows[0]).toMatchObject({ x: 0, y: 1, blur: 2 })
  })
})

describe('isTokenDocument', () => {
  it('accepts the generated document and refuses a broken one', () => {
    expect(isTokenDocument(doc)).toBe(true)
    expect(isTokenDocument({ ...doc, web: { color: { x: { $value: 1 } } } })).toBe(false)
    expect(isTokenDocument(null)).toBe(false)
  })
})

describe('parsers', () => {
  it('reads #rrggbbaa', () => {
    expect(parseColor('#00000099')?.a).toBeCloseTo(0.6, 2)
    expect(parseColor('red')).toBeNull()
  })
  it('reads px and rem', () => {
    expect(parseLength('0.75rem')).toBe(12)
    expect(parseLength('4px')).toBe(4)
    expect(parseLength('auto')).toBeNull()
  })
  it('refuses a shadow it cannot read', () => {
    expect(parseShadow('inherit')).toBeNull()
  })
})
