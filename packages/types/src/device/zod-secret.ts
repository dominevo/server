/**
 * Secret declaration on a Zod config schema (D783).
 *
 * A field is a secret because its schema SAYS so — `.meta({ secret: true })`,
 * spelled {@link SECRET_META} — never because its key looks like a credential.
 * It is the Zod twin of `secret: true` / `type: 'password'` on a config-UI
 * field (`isSecretConfigField`), and every consumer that treats secrets
 * specially reads it: the settings form (`zodEntriesToConfigUI`), the paths a
 * device advertises at `registerDevice` (`secretConfigPaths`, which the
 * non-admin redaction withholds at any depth), and the keychain later.
 *
 * Zod keeps `.meta()` in `z.globalRegistry`, which lives on `globalThis`, so a
 * declaration made by an addon's own copy of zod is visible here.
 */
import { z } from 'zod'

/**
 * `{ secret: true }` — the one spelling of "this field holds a credential".
 *
 * Addons write the LITERAL `.meta({ secret: true })` rather than importing
 * this constant: an addon running against an older `@dominevo/types` would
 * otherwise call `.meta(undefined)`, which in zod v4 is the metadata GETTER
 * and returns no schema at all.
 */
export const SECRET_META = { secret: true } as const

export interface ZodInternalDef {
  readonly type?: string
  readonly innerType?: z.ZodType
  readonly in?: z.ZodType
  readonly out?: z.ZodType
  readonly shape?: Record<string, z.ZodType>
  readonly element?: z.ZodType
  readonly valueType?: z.ZodType
  readonly options?: readonly z.ZodType[]
  readonly left?: z.ZodType
  readonly right?: z.ZodType
  /** A `default` wrapper: a getter that yields the value, or calls the factory. */
  readonly defaultValue?: unknown
}

export function zodDefOf(schema: z.ZodType): ZodInternalDef {
  const zodBag: unknown = Reflect.get(schema, '_zod')
  if (typeof zodBag !== 'object' || zodBag === null) return {}
  const def: unknown = Reflect.get(zodBag, 'def')
  if (typeof def !== 'object' || def === null) return {}
  return def as ZodInternalDef
}

function declaredHere(schema: z.ZodType): boolean {
  const meta = z.globalRegistry.get(schema) as { secret?: unknown } | undefined
  return meta?.secret === true
}

/** Wrapper kinds whose `innerType` is the field itself. */
const WRAPPERS: ReadonlySet<string> = new Set([
  'optional',
  'nullable',
  'default',
  'prefault',
  'catch',
  'readonly',
  'nonoptional',
])

/**
 * The schema layers that make up ONE field: the schema itself and every
 * wrapper below it (optional / default / nullable / readonly / catch), plus
 * both sides of a pipe (`z.preprocess` puts the real schema on `out`,
 * `.transform` on `in`).
 */
export function zodLayersOf(schema: z.ZodType): readonly z.ZodType[] {
  const out: z.ZodType[] = []
  const queue: z.ZodType[] = [schema]
  while (queue.length > 0) {
    const s = queue.shift()
    if (!s || out.includes(s)) continue
    out.push(s)
    const def = zodDefOf(s)
    if (def.type !== undefined && WRAPPERS.has(def.type) && def.innerType) queue.push(def.innerType)
    if (def.type === 'pipe') {
      if (def.in) queue.push(def.in)
      if (def.out) queue.push(def.out)
    }
  }
  return out
}

/** True when any layer of this field declares `.meta({ secret: true })`. */
export function isZodSecret(schema: z.ZodType): boolean {
  return zodLayersOf(schema).some(declaredHere)
}

/**
 * Every declared secret path in a config schema: dotted keys, `[]` for "each
 * element of this array" (`connection.password`, `rows[].token`), `{}` for "each value of this
 * map" (`applianceSecrets{}`). A declared
 * object or array is reported as one path and not descended into — everything
 * under it is secret.
 */
export function collectZodSecretPaths(schema: z.ZodType, prefix = ''): readonly string[] {
  if (isZodSecret(schema)) return prefix.length > 0 ? [prefix] : []
  const paths: string[] = []
  for (const layer of zodLayersOf(schema)) {
    const def = zodDefOf(layer)
    if (def.type === 'object' && def.shape) {
      for (const [key, child] of Object.entries(def.shape)) {
        paths.push(...collectZodSecretPaths(child, prefix ? `${prefix}.${key}` : key))
      }
    } else if (def.type === 'array' && def.element) {
      paths.push(...collectZodSecretPaths(def.element, `${prefix}[]`))
    } else if (def.type === 'record' && def.valueType) {
      // A map keyed by an id the body chooses (`applianceSecrets: { [id]: secret }`): one level,
      // each value its own secret, the key stays in the row.
      paths.push(...collectZodSecretPaths(def.valueType, `${prefix}{}`))
    } else if (def.type === 'union' && def.options) {
      // A (discriminated) union's variants share the path: a secret in ANY
      // variant is a secret at that path (ecowitt's local vs listener transport).
      for (const option of def.options) paths.push(...collectZodSecretPaths(option, prefix))
    } else if (def.type === 'intersection') {
      if (def.left) paths.push(...collectZodSecretPaths(def.left, prefix))
      if (def.right) paths.push(...collectZodSecretPaths(def.right, prefix))
    }
  }
  return [...new Set(paths)]
}

const SECRET_MASK = '***'

type SecretPathToken =
  | { readonly kind: 'key'; readonly name: string }
  | { readonly kind: 'each' }
  | { readonly kind: 'values' }

function secretPathTokens(path: string): readonly SecretPathToken[] {
  const tokens: SecretPathToken[] = []
  for (const m of path.matchAll(/\[\]|\{\}|[^.[\]{}]+/g)) {
    const t = m[0]
    tokens.push(
      t === '[]' ? { kind: 'each' } : t === '{}' ? { kind: 'values' } : { kind: 'key', name: t },
    )
  }
  return tokens
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function maskAt(value: unknown, tokens: readonly SecretPathToken[]): unknown {
  const [head, ...rest] = tokens
  if (head === undefined) return SECRET_MASK
  if (head.kind === 'each') {
    return Array.isArray(value) ? value.map((item: unknown) => maskAt(item, rest)) : value
  }
  if (!isRecordValue(value)) return value
  if (head.kind === 'values') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskAt(v, rest)]))
  }
  if (!Object.hasOwn(value, head.name)) return value
  return { ...value, [head.name]: maskAt(value[head.name], rest) }
}

/**
 * A copy of `value` with every field the schema declares secret replaced by `***` (an object or
 * array declared secret goes whole). The one way a method argument is made safe to log or echo.
 */
export function redactZodSecrets(schema: z.ZodType, value: unknown): unknown {
  let out = value
  for (const path of collectZodSecretPaths(schema)) out = maskAt(out, secretPathTokens(path))
  return out
}
