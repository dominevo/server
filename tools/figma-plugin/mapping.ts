/**
 * Pure mapping from `docs/design/figma-tokens.json` to what the plugin creates:
 * Figma Variables (one collection per library, `dark` and `light` modes), text
 * styles and effect styles. No Figma API here; `code.ts` is the thin shell that
 * applies these definitions by name, so a re-run updates and never duplicates.
 */

export type TokenType = 'color' | 'dimension' | 'fontFamily' | 'fontWeight' | 'shadow'

export interface TokenLeaf {
  readonly $value: string
  readonly $type: TokenType
  readonly $extensions: { readonly mode: { readonly dark: string; readonly light: string } }
}

export type TokenGroups = Readonly<Record<string, Readonly<Record<string, TokenLeaf>>>>

export interface TokenDocument {
  readonly web: TokenGroups
  readonly mobile: TokenGroups
  readonly shared: TokenGroups
}

export const MODES = ['dark', 'light'] as const
export type ModeName = (typeof MODES)[number]

export const COLLECTIONS = ['web', 'mobile', 'shared'] as const
export type CollectionName = (typeof COLLECTIONS)[number]

export interface Rgba {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}

export interface AliasRef {
  readonly collection: string
  readonly name: string
}

export type VariableValue =
  | { readonly kind: 'color'; readonly value: Rgba }
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'alias'; readonly value: AliasRef }

export interface VariableDef {
  readonly collection: CollectionName
  /** `group/name`, Figma's own folder separator */
  readonly name: string
  readonly resolvedType: 'COLOR' | 'FLOAT' | 'STRING'
  readonly values: Readonly<Record<ModeName, VariableValue>>
}

export interface TextStyleDef {
  readonly name: string
  readonly fontSize: number
  readonly lineHeight: number | null
}

export interface EffectDef {
  readonly x: number
  readonly y: number
  readonly blur: number
  readonly spread: number
  readonly color: Rgba
}

export interface EffectStyleDef {
  readonly name: string
  readonly shadows: readonly EffectDef[]
}

const TOKEN_TYPES: readonly string[] = ['color', 'dimension', 'fontFamily', 'fontWeight', 'shadow']

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isLeaf(v: unknown): v is TokenLeaf {
  if (!isRecord(v) || typeof v['$value'] !== 'string' || typeof v['$type'] !== 'string')
    return false
  const ext = v['$extensions']
  const mode = isRecord(ext) ? ext['mode'] : undefined
  return (
    TOKEN_TYPES.includes(v['$type']) &&
    isRecord(mode) &&
    typeof mode['dark'] === 'string' &&
    typeof mode['light'] === 'string'
  )
}

function isGroups(v: unknown): v is TokenGroups {
  return isRecord(v) && Object.values(v).every((g) => isRecord(g) && Object.values(g).every(isLeaf))
}

/** The JSON import is untyped data: the shell trusts it only after this passes. */
export function isTokenDocument(v: unknown): v is TokenDocument {
  return isRecord(v) && isGroups(v['web']) && isGroups(v['mobile']) && isGroups(v['shared'])
}

const ALIAS = /^\{([a-z]+)\.(.+)\}$/
const REM_PX = 16

export function parseColor(value: string): Rgba | null {
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)
  if (!m) return null
  let hex = m[1]
  if (hex.length <= 4) hex = hex.replace(/./g, (c) => c + c)
  const channel = (i: number): number => parseInt(hex.slice(i, i + 2), 16) / 255
  return { r: channel(0), g: channel(2), b: channel(4), a: hex.length === 8 ? channel(6) : 1 }
}

/** `12px` and `0.75rem` are 12; anything else is not a length. */
export function parseLength(value: string): number | null {
  const m = /^(-?\d*\.?\d+)(px|rem)?$/.exec(value.trim())
  if (!m) return null
  const n = Number(m[1])
  return m[2] === 'rem' ? n * REM_PX : n
}

function aliasOf(value: string): AliasRef | null {
  const m = ALIAS.exec(value)
  if (!m) return null
  return { collection: m[1], name: m[2].replace('.', '/') }
}

function toValue(token: TokenLeaf, raw: string): VariableValue | null {
  const alias = aliasOf(raw)
  if (alias) return { kind: 'alias', value: alias }
  switch (token.$type) {
    case 'color': {
      const rgba = parseColor(raw)
      return rgba ? { kind: 'color', value: rgba } : null
    }
    case 'dimension': {
      const n = parseLength(raw)
      return n === null ? null : { kind: 'number', value: n }
    }
    case 'fontWeight': {
      const n = Number(raw)
      return Number.isFinite(n) ? { kind: 'number', value: n } : null
    }
    case 'fontFamily':
      return { kind: 'string', value: raw }
    case 'shadow':
      return null
  }
}

function resolvedTypeOf(type: TokenType): VariableDef['resolvedType'] | null {
  switch (type) {
    case 'color':
      return 'COLOR'
    case 'dimension':
    case 'fontWeight':
      return 'FLOAT'
    case 'fontFamily':
      return 'STRING'
    case 'shadow':
      return null
  }
}

export function variableDefs(doc: TokenDocument): VariableDef[] {
  const out: VariableDef[] = []
  for (const collection of COLLECTIONS) {
    for (const [group, members] of Object.entries(doc[collection])) {
      for (const [name, token] of Object.entries(members)) {
        const resolvedType = resolvedTypeOf(token.$type)
        const dark = toValue(token, token.$extensions.mode.dark)
        const light = toValue(token, token.$extensions.mode.light)
        if (resolvedType === null || dark === null || light === null) continue
        out.push({ collection, name: `${group}/${name}`, resolvedType, values: { dark, light } })
      }
    }
  }
  return out
}

/** One text style per `text` size token, `web/text/body`; a `<size>--line-height` token sets the line height. */
export function textStyleDefs(doc: TokenDocument): TextStyleDef[] {
  const out: TextStyleDef[] = []
  for (const library of ['web', 'mobile'] as const) {
    const sizes = doc[library]['text'] ?? {}
    for (const [name, token] of Object.entries(sizes)) {
      if (name.includes('--')) continue
      const fontSize = parseLength(token.$value)
      if (fontSize === null) continue
      const lh = sizes[`${name}--line-height`]
      out.push({
        name: `${library}/text/${name}`,
        fontSize,
        lineHeight: lh ? parseLength(lh.$value) : null,
      })
    }
  }
  return out
}

function splitShadows(value: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === ',' && depth === 0) {
      parts.push(value.slice(start, i))
      start = i + 1
    }
  }
  parts.push(value.slice(start))
  return parts.map((p) => p.trim()).filter((p) => p !== '')
}

/** `0 1px 2px 0 #00000033`: x, y, blur, optional spread, then a hex colour. */
export function parseShadow(value: string): EffectDef | null {
  const tokens = value.split(/\s+/).filter((t) => t !== '')
  const color = tokens.find((t) => t.startsWith('#'))
  const rgba = color ? parseColor(color) : null
  const lengths = tokens.filter((t) => !t.startsWith('#') && t !== 'inset').map(parseLength)
  if (!rgba || lengths.length < 2 || lengths.some((n) => n === null)) return null
  const [x = 0, y = 0, blur = 0, spread = 0] = lengths.map((n) => n ?? 0)
  return { x, y, blur, spread, color: rgba }
}

export function effectStyleDefs(doc: TokenDocument): EffectStyleDef[] {
  const out: EffectStyleDef[] = []
  for (const library of ['web', 'mobile'] as const) {
    for (const [name, token] of Object.entries(doc[library]['shadow'] ?? {})) {
      const shadows = splitShadows(token.$value).map(parseShadow)
      if (shadows.length === 0 || shadows.some((s) => s === null)) continue
      out.push({
        name: `${library}/shadow/${name}`,
        shadows: shadows.flatMap((s) => (s ? [s] : [])),
      })
    }
  }
  return out
}
