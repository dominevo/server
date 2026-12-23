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
 * Not filled: a secret field (the engine's redaction owns it), a default
 * that differs between two calls (an id, a timestamp): inventing one for a
 * stored record would make every read of it answer differently, defaults
 * inside unions, record values and tuples, and anything the store answers on
 * its own (queries, counts and aggregates over a defaulted field).
 *
 * Zod does not say whether a default is a value or a factory, so each default
 * is sampled twice, on two DIFFERENT clock ticks and without waiting: the
 * first sample when the plan is built, the second on the first read after the
 * clock moved. A default that changed is dropped for good. Until it is
 * confirmed a default that looks like a time (a number past 1e11, an ISO
 * string) is not filled, so a timestamp factory is never invented.
 */
import type { z } from 'zod'
import { isZodSecret, zodDefOf, zodLayersOf } from '../device/zod-secret.js'

export interface DefaultEntry {
  readonly value: unknown
  /** Reads the default again (a factory answers differently, a value the same). */
  readonly resample: () => unknown
  /** `pending` until a second sample on a later clock tick agrees. */
  state: 'pending' | 'stable'
}

export interface ReadDefaultsPlan {
  /** Defaults by key; a missing key gets a copy. */
  readonly defaults: Map<string, DefaultEntry>
  /** Nested object fields. */
  readonly children: ReadonlyMap<string, ReadDefaultsPlan>
  /** Array fields whose elements are objects. */
  readonly elements: ReadonlyMap<string, ReadDefaultsPlan>
}

const EMPTY: ReadDefaultsPlan = { defaults: new Map(), children: new Map(), elements: new Map() }

function isEmpty(plan: ReadDefaultsPlan): boolean {
  return plan.defaults.size === 0 && plan.children.size === 0 && plan.elements.size === 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** A value that reads as a point in time: an epoch number or an ISO date string. */
function looksLikeTime(value: unknown): boolean {
  if (value instanceof Date) return true
  if (typeof value === 'number') return value > 1e11
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value)
}

/** The first sample of a `default` layer, or null when it is not one (or answers nothing). */
function sampleDefault(layer: z.ZodType): DefaultEntry | null {
  const def = zodDefOf(layer)
  if (def.type !== 'default') return null
  try {
    const value = def.defaultValue
    if (value === undefined) return null
    // A random factory (an id) already differs between two immediate reads.
    if (!sameValue(value, def.defaultValue)) return null
    return { value, resample: () => zodDefOf(layer).defaultValue, state: 'pending' }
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

interface PendingEntry {
  readonly owner: Map<string, DefaultEntry>
  readonly key: string
}

/** Compute the plan of an object schema (a non-object schema has an empty plan). */
function planOf(schema: z.ZodType, depth: number, entries: PendingEntry[]): ReadDefaultsPlan {
  if (depth > 6) return EMPTY
  const defaults = new Map<string, DefaultEntry>()
  const children = new Map<string, ReadDefaultsPlan>()
  const elements = new Map<string, ReadDefaultsPlan>()
  for (const shape of objectShapes(schema)) {
    for (const [key, field] of Object.entries(shape)) {
      if (isZodSecret(field)) continue
      for (const layer of zodLayersOf(field)) {
        const found = sampleDefault(layer)
        if (found !== null) {
          defaults.set(key, found)
          entries.push({ owner: defaults, key })
          break
        }
      }
      const child = planOf(field, depth + 1, entries)
      if (!isEmpty(child)) children.set(key, child)
      const element = arrayElementOf(field)
      if (element !== null) {
        const elementPlan = planOf(element, depth + 1, entries)
        if (!isEmpty(elementPlan)) elements.set(key, elementPlan)
      }
    }
  }
  return { defaults, children, elements }
}

/** The read defaults of one kind: the plan, and the second sample that confirms its defaults. */
export class ReadDefaults {
  private readonly plan: ReadDefaultsPlan
  private pending: PendingEntry[]
  /** Read AFTER the first samples: a later tick than this one is later than every sample. */
  private readonly builtAt: number

  constructor(schema: z.ZodType) {
    const entries: PendingEntry[] = []
    this.plan = planOf(schema, 0, entries)
    this.pending = entries
    this.builtAt = Date.now()
  }

  /** Second sample, on a later clock tick; a default that changed is dropped for good. */
  private settle(): void {
    if (this.pending.length === 0 || Date.now() <= this.builtAt) return
    for (const { owner, key } of this.pending) {
      const entry = owner.get(key)
      if (entry === undefined) continue
      let again: unknown
      try {
        again = entry.resample()
      } catch {
        owner.delete(key)
        continue
      }
      if (sameValue(entry.value, again)) entry.state = 'stable'
      else owner.delete(key)
    }
    this.pending = []
  }

  fill(body: unknown, report: FillReport): unknown {
    this.settle()
    return fillReadDefaults(this.plan, body, report)
  }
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
  for (const [key, entry] of plan.defaults) {
    if (!Object.prototype.hasOwnProperty.call(body, key) || body[key] === undefined) {
      if (entry.state === 'pending' && looksLikeTime(entry.value)) continue
      current()[key] = structuredClone(entry.value)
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
