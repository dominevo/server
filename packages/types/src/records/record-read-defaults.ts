/**
 * Defaults on READ. A record body is validated (and its `.default()` fields
 * filled) only when it is written, so a body stored before a field existed
 * comes back without it while its type says it is there. A kind handle fills
 * the missing fields from the schema, in memory, on every read.
 *
 * The plan is computed ONCE per kind from the schema: the stable defaults of
 * each object level, and where objects nest (a field, or the element of an
 * array). A read then costs a key check per planned field and allocates only
 * for a body that is actually missing something. Nothing parses, so a body the
 * schema no longer accepts is returned as it is, unknown keys and all; nothing
 * is written back and the stored view is never mutated.
 *
 * Not filled: a secret field (the engine's redaction owns it), and a default
 * that differs between two calls (an id, a timestamp): inventing one for a
 * stored record would make every read of it answer differently.
 */
import type { z } from 'zod'
import { isZodSecret, zodDefOf, zodLayersOf } from '../device/zod-secret.js'

export interface ReadDefaultsPlan {
  /** Stable defaults by key; a missing key gets a copy. */
  readonly defaults: ReadonlyMap<string, unknown>
  /** Nested object fields. */
  readonly children: ReadonlyMap<string, ReadDefaultsPlan>
  /** Array fields whose elements are objects. */
  readonly elements: ReadonlyMap<string, ReadDefaultsPlan>
}

const EMPTY: ReadDefaultsPlan = {
  defaults: new Map(),
  children: new Map(),
  elements: new Map(),
}

function isEmpty(plan: ReadDefaultsPlan): boolean {
  return plan.defaults.size === 0 && plan.children.size === 0 && plan.elements.size === 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The value of a `default` layer when two calls agree, `undefined` when it is a factory that varies. */
function stableDefault(layer: z.ZodType): { readonly value: unknown } | null {
  const def = zodDefOf(layer)
  if (def.type !== 'default') return null
  try {
    const first = def.defaultValue
    // A timestamp factory answers the same twice inside one millisecond.
    const t = Date.now()
    while (Date.now() === t) {
      /* wait for the clock to move */
    }
    const second = def.defaultValue
    if (first === undefined) return null
    return JSON.stringify(first) === JSON.stringify(second) ? { value: first } : null
  } catch {
    return null
  }
}

function objectShapes(schema: z.ZodType): readonly Record<string, z.ZodType>[] {
  const shapes: Record<string, z.ZodType>[] = []
  for (const layer of zodLayersOf(schema)) {
    const def = zodDefOf(layer)
    if (def.type === 'object' && def.shape) shapes.push(def.shape)
  }
  return shapes
}

function arrayElementOf(schema: z.ZodType): z.ZodType | null {
  for (const layer of zodLayersOf(schema)) {
    const def = zodDefOf(layer)
    if (def.type === 'array' && def.element) return def.element
  }
  return null
}

/** Compute the plan of an object schema (a non-object schema has an empty plan). */
export function buildReadDefaultsPlan(schema: z.ZodType, depth = 0): ReadDefaultsPlan {
  if (depth > 6) return EMPTY
  const defaults = new Map<string, unknown>()
  const children = new Map<string, ReadDefaultsPlan>()
  const elements = new Map<string, ReadDefaultsPlan>()
  for (const shape of objectShapes(schema)) {
    for (const [key, field] of Object.entries(shape)) {
      if (isZodSecret(field)) continue
      for (const layer of zodLayersOf(field)) {
        const found = stableDefault(layer)
        if (found !== null) {
          defaults.set(key, found.value)
          break
        }
      }
      const child = buildReadDefaultsPlan(field, depth + 1)
      if (!isEmpty(child)) children.set(key, child)
      const element = arrayElementOf(field)
      if (element !== null) {
        const elementPlan = buildReadDefaultsPlan(element, depth + 1)
        if (!isEmpty(elementPlan)) elements.set(key, elementPlan)
      }
    }
  }
  return { defaults, children, elements }
}

/** The fields a read filled, as dotted paths, for the one-time debug line. */
export interface FillReport {
  readonly filled: Set<string>
}

/**
 * `body` with the missing fields filled. Returns `body` itself when nothing is
 * missing; never mutates it. A value that is not an object is returned as is.
 */
export function fillReadDefaults(
  plan: ReadDefaultsPlan,
  body: unknown,
  report: FillReport,
  path = '',
): unknown {
  if (!isRecord(body)) return body
  let out: Record<string, unknown> | null = null
  const at = (key: string): string => (path === '' ? key : `${path}.${key}`)
  const current = (): Record<string, unknown> => {
    if (out === null) out = { ...body }
    return out
  }
  for (const [key, value] of plan.defaults) {
    if (!Object.prototype.hasOwnProperty.call(body, key) || body[key] === undefined) {
      current()[key] = structuredClone(value)
      report.filled.add(at(key))
    }
  }
  for (const [key, child] of plan.children) {
    const value = (out ?? body)[key]
    const filled = fillReadDefaults(child, value, report, at(key))
    if (filled !== value) current()[key] = filled
  }
  for (const [key, element] of plan.elements) {
    const value = (out ?? body)[key]
    if (!Array.isArray(value)) continue
    let changed = false
    const mapped = value.map((item: unknown) => {
      const filled = fillReadDefaults(element, item, report, `${at(key)}[]`)
      if (filled !== item) changed = true
      return filled
    })
    if (changed) current()[key] = mapped
  }
  return out ?? body
}
