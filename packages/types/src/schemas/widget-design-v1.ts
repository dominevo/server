/**
 * The one-time conversion of a stored `WidgetDesign` v1 (planning#1353, template-based) to v2
 * (planning#1399), the function of the v1 `template` described in the schema doc, section 1:
 * `id`, `name`, `tap`, `families` and `style` are kept, the bindings become sources, the format
 * and the range move onto the sources, and the template picks the preset trees
 * (`widget-presets.ts`). It is read by the hub migration only: nothing else in the product knows
 * a v1 design, and v1 is no longer a schema of the contract.
 *
 * The reader below is deliberately loose about fields the conversion drops (a state `tone`) and
 * strict about the ones it needs: a design it cannot read, or a template it cannot lay out, is
 * `unconvertible` with the reason, never converted into a half design.
 */
import { z } from 'zod'
import { isPaletteEntryId } from '../catalogs/palette-entries.js'
import {
  CAMERA_SOURCE_KEY,
  type LegacyWidgetTemplate,
  multiTrees,
  rekeyTree,
  TEMPLATE_SOURCE_KEY,
  TEMPLATE_TREES,
  type WidgetTrees,
} from './widget-presets.js'
import {
  type WidgetDesign,
  WidgetDesignSchema,
  type WidgetFormat,
  type WidgetRange,
  type WidgetRangeEnd,
  type WidgetSizeClass,
  WidgetSizeClassSchema,
  type WidgetSource,
  WidgetStyleSchema,
  WidgetTapSchema,
  widgetDesignBoundsViolation,
} from './widget-design.js'

const V1_FAMILIES = [
  'small',
  'medium',
  'accessoryCircular',
  'accessoryRectangular',
  'accessoryInline',
  'accessoryCorner',
] as const

const V1BindingSchema = z.object({
  key: z.string().min(1).max(64),
  deviceId: z.number().int().nonnegative(),
  cap: z.string().min(1).optional(),
  path: z.string().min(1).optional(),
  label: z.string().min(1).max(64).optional(),
})
type V1Binding = z.infer<typeof V1BindingSchema>

const V1RangeEndSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fixed'), value: z.number() }),
  z.object({ kind: z.literal('device'), binding: V1BindingSchema }),
])
type V1RangeEnd = z.infer<typeof V1RangeEndSchema>

/** What a stored v1 design looked like; the fields the conversion drops are not read. */
export const LegacyWidgetDesignV1Schema = z.object({
  version: z.literal(1),
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  families: z.array(z.enum(V1_FAMILIES)).min(1),
  template: z.enum(['device-state', 'value', 'gauge', 'camera-snapshot', 'multi']),
  bindings: z.array(V1BindingSchema).max(32),
  style: WidgetStyleSchema.optional(),
  format: z
    .object({
      unit: z.string().min(1).optional(),
      precision: z.number().int().min(0).max(10).optional(),
    })
    .optional(),
  range: z
    .object({ min: V1RangeEndSchema.optional(), max: V1RangeEndSchema.optional() })
    .optional(),
  tap: WidgetTapSchema.optional(),
})
export type LegacyWidgetDesignV1 = z.infer<typeof LegacyWidgetDesignV1Schema>

/** The reason a stored design could not be made a v2 one. */
export type WidgetConversionFailure =
  | { readonly reason: 'not-v1'; readonly detail: string }
  | { readonly reason: 'no-binding'; readonly detail: string }
  | { readonly reason: 'invalid-result'; readonly detail: string }

export type WidgetConversion =
  | {
      readonly status: 'converted'
      readonly design: WidgetDesign
      /** What the conversion changed beyond the shape (a colour role that no longer exists). */
      readonly notes: readonly string[]
    }
  | { readonly status: 'unconvertible'; readonly failure: WidgetConversionFailure }

const fail = (failure: WidgetConversionFailure): WidgetConversion => ({
  status: 'unconvertible',
  failure,
})

function sourceOf(binding: V1Binding, format: WidgetFormat | undefined): WidgetSource {
  return {
    key: binding.key,
    kind: 'device',
    deviceId: binding.deviceId,
    ...(binding.cap === undefined ? {} : { cap: binding.cap }),
    ...(binding.path === undefined ? {} : { path: binding.path }),
    ...(binding.label === undefined ? {} : { label: binding.label }),
    ...(format === undefined ? {} : { format }),
  }
}

/** A gauge end: a device-bound end names a source of the design, adding it when the bindings lack it. */
function rangeEndOf(
  end: V1RangeEnd | undefined,
  extra: WidgetSource[],
  known: Set<string>,
): WidgetRangeEnd | undefined {
  if (end === undefined) return undefined
  if (end.kind === 'fixed') return { kind: 'fixed', value: end.value }
  if (!known.has(end.binding.key)) {
    known.add(end.binding.key)
    extra.push(sourceOf(end.binding, undefined))
  }
  return { kind: 'source', key: end.binding.key }
}

function treesFor(template: LegacyWidgetTemplate, keys: readonly string[]): WidgetTrees {
  if (template === 'multi') return multiTrees(keys)
  const main = keys[0] ?? TEMPLATE_SOURCE_KEY
  const from = template === 'camera-snapshot' ? CAMERA_SOURCE_KEY : TEMPLATE_SOURCE_KEY
  const trees: WidgetTrees = {}
  for (const [size, tree] of Object.entries(TEMPLATE_TREES[template])) {
    const className = WidgetSizeClassSchema.safeParse(size)
    if (className.success) trees[className.data] = rekeyTree(tree, from, main)
  }
  return trees
}

/** Convert one stored value. `raw` is whatever the store held; anything that is not a v1 design is `not-v1`. */
/**
 * A stored `style.colorRole` the palette no longer has drops that one field, not the design:
 * the widget falls back to its tone. Returns the design to read and what was dropped.
 */
function withoutUnknownColorRole(raw: unknown): {
  readonly raw: unknown
  readonly note: string | null
} {
  if (typeof raw !== 'object' || raw === null) return { raw, note: null }
  const style: unknown = Reflect.get(raw, 'style')
  if (typeof style !== 'object' || style === null) return { raw, note: null }
  const role: unknown = Reflect.get(style, 'colorRole')
  if (role === undefined || (typeof role === 'string' && isPaletteEntryId(role)))
    return { raw, note: null }
  const { colorRole: _dropped, ...kept } = Object.fromEntries(Object.entries(style))
  return {
    raw: { ...Object.fromEntries(Object.entries(raw)), style: kept },
    note: `style.colorRole ${JSON.stringify(role)} is not a palette entry, dropped`,
  }
}

export function convertWidgetDesignV1(input: unknown): WidgetConversion {
  const { raw, note } = withoutUnknownColorRole(input)
  const parsed = LegacyWidgetDesignV1Schema.safeParse(raw)
  if (!parsed.success)
    return fail({ reason: 'not-v1', detail: parsed.error.issues[0]?.message ?? 'unreadable' })
  const v1 = parsed.data
  if (v1.bindings.length === 0) {
    return fail({ reason: 'no-binding', detail: `a ${v1.template} design with no binding` })
  }
  const camera = v1.template === 'camera-snapshot'
  const known = new Set(v1.bindings.map((b) => b.key))
  const format: WidgetFormat | undefined = v1.format
  const extra: WidgetSource[] = []
  const min = rangeEndOf(v1.range?.min, extra, known)
  const max = rangeEndOf(v1.range?.max, extra, known)
  const range: WidgetRange | undefined =
    min === undefined && max === undefined
      ? undefined
      : { ...(min ? { min } : {}), ...(max ? { max } : {}) }

  const sources: WidgetSource[] = camera
    ? [{ key: CAMERA_SOURCE_KEY, kind: 'camera', deviceId: v1.bindings[0]?.deviceId ?? 0 }]
    : v1.bindings.map((binding, i): WidgetSource => {
        const base = sourceOf(binding, v1.template === 'multi' || i === 0 ? format : undefined)
        return i === 0 && range !== undefined && base.kind === 'device' ? { ...base, range } : base
      })
  const allSources = [...sources, ...extra]
  const trees = treesFor(v1.template, camera ? [CAMERA_SOURCE_KEY] : v1.bindings.map((b) => b.key))
  const sizes: WidgetTrees = {}
  const families: WidgetSizeClass[] = []
  for (const family of v1.families) {
    const tree =
      trees[family] ?? (family === 'accessoryCorner' ? trees.accessoryCircular : undefined)
    if (tree === undefined || families.includes(family)) continue
    sizes[family] = tree
    families.push(family)
  }
  const candidate = {
    version: 2,
    id: v1.id,
    name: v1.name,
    families,
    sources: allSources,
    ...(v1.style === undefined ? {} : { style: v1.style }),
    sizes,
    tap: v1.tap ?? 'open-app',
  }
  const design = WidgetDesignSchema.safeParse(candidate)
  if (!design.success) {
    return fail({ reason: 'invalid-result', detail: design.error.issues[0]?.message ?? 'invalid' })
  }
  const violation = widgetDesignBoundsViolation(design.data)
  if (violation !== null) return fail({ reason: 'invalid-result', detail: violation })
  return { status: 'converted', design: design.data, notes: note === null ? [] : [note] }
}

/** The designs of a stored `viewer.widgets` value: v2 ones kept, v1 ones converted, the rest named. */
export interface WidgetListConversion {
  /** v2 designs exactly as stored (never the schema-stripped copy), converted ones as converted. */
  readonly designs: readonly unknown[]
  /** What conversions changed beyond the shape, by design id. */
  readonly notes: readonly string[]
  /** How many designs were v1 and became v2. */
  readonly converted: number
  /** Designs that could not be converted, by id (`null` = the element had no readable id). */
  readonly dropped: readonly {
    readonly id: string | null
    readonly failure: WidgetConversionFailure
  }[]
  /** False when the value was not a `{ designs: [...] }` list: nothing to write. */
  readonly isList: boolean
}

function idOf(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null
  const id: unknown = Reflect.get(raw, 'id')
  return typeof id === 'string' ? id : null
}

/** Convert every element of a stored list; a v2 design passes through untouched (idempotent). */
export function convertWidgetDesignList(value: unknown): WidgetListConversion {
  const list: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'designs') : undefined
  if (!Array.isArray(list)) {
    return { designs: [], notes: [], converted: 0, dropped: [], isList: false }
  }
  const designs: unknown[] = []
  const notes: string[] = []
  const dropped: { id: string | null; failure: WidgetConversionFailure }[] = []
  let converted = 0
  for (const element of list) {
    const kept = WidgetDesignSchema.safeParse(element)
    if (kept.success) {
      designs.push(element)
      continue
    }
    const result = convertWidgetDesignV1(element)
    if (result.status === 'converted') {
      designs.push(result.design)
      notes.push(...result.notes.map((n) => `${idOf(element) ?? '(no id)'}: ${n}`))
      converted += 1
    } else {
      dropped.push({ id: idOf(element), failure: result.failure })
    }
  }
  return { designs, notes, converted, dropped, isList: true }
}
