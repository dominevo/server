/**
 * The closed schema subset an app may ask the AI assistant to answer in (planning#1520).
 *
 * One rule, two readers: the hub validates a model's answer with it, and the viewer shell validates
 * the answer of an on-device engine with the same function. It is deliberately small: an object of
 * leaves, arrays of leaves, and one more object level. Every property is required, every object is
 * closed, and an unknown keyword is refused, so "the schema said X" has one meaning on every engine.
 *
 * Pure: no Node import, no I/O. It is re-exported by `@dominevo/types/client`.
 */
import { z } from 'zod'

/** Most properties one object may declare. */
export const AI_SCHEMA_MAX_PROPERTIES = 24
/** Most items an array may hold, declared or not. */
export const AI_SCHEMA_MAX_ITEMS = 50
/** Longest string a `string` leaf accepts, declared or not. */
export const AI_SCHEMA_MAX_STRING = 4000

const PropertyNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)

const StringLeafSchema = z
  .object({
    type: z.literal('string'),
    maxLength: z.number().int().positive().max(AI_SCHEMA_MAX_STRING).optional(),
  })
  .strict()
const EnumLeafSchema = z
  .object({ type: z.literal('enum'), values: z.array(z.string().min(1).max(100)).min(1).max(50) })
  .strict()
const IntegerLeafSchema = z
  .object({ type: z.literal('integer'), minimum: z.number().int(), maximum: z.number().int() })
  .strict()
const NumberLeafSchema = z
  .object({ type: z.literal('number'), minimum: z.number(), maximum: z.number() })
  .strict()
const BooleanLeafSchema = z.object({ type: z.literal('boolean') }).strict()

/** A value with no structure of its own. */
export const AiSchemaLeafSchema = z.discriminatedUnion('type', [
  StringLeafSchema,
  EnumLeafSchema,
  IntegerLeafSchema,
  NumberLeafSchema,
  BooleanLeafSchema,
])
export type AiSchemaLeaf = z.infer<typeof AiSchemaLeafSchema>

function boundedProperties<T extends z.ZodType>(value: T) {
  return z.record(PropertyNameSchema, value).refine(
    (props) => {
      const count = Object.keys(props).length
      return count >= 1 && count <= AI_SCHEMA_MAX_PROPERTIES
    },
    `an object declares 1 to ${String(AI_SCHEMA_MAX_PROPERTIES)} properties`,
  )
}

/** An object whose properties are all leaves: the deepest object level there is. */
export const AiSchemaLeafObjectSchema = z
  .object({ type: z.literal('object'), properties: boundedProperties(AiSchemaLeafSchema) })
  .strict()
export type AiSchemaLeafObject = z.infer<typeof AiSchemaLeafObjectSchema>

export const AiSchemaArraySchema = z
  .object({
    type: z.literal('array'),
    items: z.discriminatedUnion('type', [
      StringLeafSchema,
      EnumLeafSchema,
      IntegerLeafSchema,
      NumberLeafSchema,
      BooleanLeafSchema,
      AiSchemaLeafObjectSchema,
    ]),
    maxItems: z.number().int().positive().max(AI_SCHEMA_MAX_ITEMS).optional(),
  })
  .strict()
export type AiSchemaArray = z.infer<typeof AiSchemaArraySchema>

/** What a property of the root object may be. */
export const AiSchemaNodeSchema = z.discriminatedUnion('type', [
  StringLeafSchema,
  EnumLeafSchema,
  IntegerLeafSchema,
  NumberLeafSchema,
  BooleanLeafSchema,
  AiSchemaArraySchema,
  AiSchemaLeafObjectSchema,
])
export type AiSchemaNode = z.infer<typeof AiSchemaNodeSchema>

/**
 * The schema an app sends: a root object, at most two object levels. A range whose minimum is above
 * its maximum is refused here, so a schema no value can satisfy never reaches a model.
 */
export const AiSchema = z
  .object({ type: z.literal('object'), properties: boundedProperties(AiSchemaNodeSchema) })
  .strict()
  .refine((schema) => rangesAreOrdered(schema), 'a minimum is above its maximum')
export type AiSchema = z.infer<typeof AiSchema>

function leafRangeOrdered(node: AiSchemaNode): boolean {
  if (node.type === 'integer' || node.type === 'number') return node.minimum <= node.maximum
  if (node.type === 'array') return leafRangeOrdered(node.items)
  if (node.type === 'object') return Object.values(node.properties).every(leafRangeOrdered)
  return true
}

function rangesAreOrdered(schema: {
  readonly properties: Readonly<Record<string, AiSchemaNode>>
}): boolean {
  return Object.values(schema.properties).every(leafRangeOrdered)
}

/** A value that passed {@link validateAgainstAiSchema}: always an object, at most two levels deep. */
export const AiJsonValueSchema = z.record(z.string(), z.unknown())
export type AiJsonValue = z.infer<typeof AiJsonValueSchema>

/**
 * Why a value does not fit. A code and a path only: the offending value is never repeated, because
 * it is a model's answer about a person's text and this result is logged.
 */
export const AI_SCHEMA_VIOLATIONS = [
  'not-an-object',
  'missing-property',
  'unknown-property',
  'wrong-type',
  'out-of-range',
  'too-long',
  'not-in-enum',
  'too-many-items',
] as const
export type AiSchemaViolation = (typeof AI_SCHEMA_VIOLATIONS)[number]

export type AiSchemaValidation =
  | { readonly ok: true; readonly value: AiJsonValue }
  | { readonly ok: false; readonly violation: AiSchemaViolation; readonly path: string }

type Fault = { readonly violation: AiSchemaViolation; readonly path: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function leafFault(value: unknown, leaf: AiSchemaLeaf, path: string): Fault | null {
  switch (leaf.type) {
    case 'string':
      if (typeof value !== 'string') return { violation: 'wrong-type', path }
      return value.length > (leaf.maxLength ?? AI_SCHEMA_MAX_STRING)
        ? { violation: 'too-long', path }
        : null
    case 'enum':
      if (typeof value !== 'string') return { violation: 'wrong-type', path }
      return leaf.values.includes(value) ? null : { violation: 'not-in-enum', path }
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return { violation: 'wrong-type', path }
      }
      return value < leaf.minimum || value > leaf.maximum
        ? { violation: 'out-of-range', path }
        : null
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { violation: 'wrong-type', path }
      }
      return value < leaf.minimum || value > leaf.maximum
        ? { violation: 'out-of-range', path }
        : null
    case 'boolean':
      return typeof value === 'boolean' ? null : { violation: 'wrong-type', path }
  }
}

function objectFault(
  value: unknown,
  properties: Readonly<Record<string, AiSchemaNode>>,
  path: string,
): Fault | null {
  if (!isPlainObject(value)) {
    return { violation: path === '' ? 'not-an-object' : 'wrong-type', path }
  }
  const at = (name: string): string => (path === '' ? name : `${path}.${name}`)
  for (const name of Object.keys(value)) {
    // The NAME of an unknown property is a model's word, not the schema's: the path stops at its parent.
    if (!Object.hasOwn(properties, name)) return { violation: 'unknown-property', path }
  }
  for (const [name, node] of Object.entries(properties)) {
    if (!Object.hasOwn(value, name)) return { violation: 'missing-property', path: at(name) }
    const fault = nodeFault(value[name], node, at(name))
    if (fault !== null) return fault
  }
  return null
}

function nodeFault(value: unknown, node: AiSchemaNode, path: string): Fault | null {
  if (node.type === 'object') return objectFault(value, node.properties, path)
  if (node.type === 'array') {
    if (!Array.isArray(value)) return { violation: 'wrong-type', path }
    if (value.length > (node.maxItems ?? AI_SCHEMA_MAX_ITEMS)) {
      return { violation: 'too-many-items', path }
    }
    for (const [index, item] of value.entries()) {
      const fault = nodeFault(item, node.items, `${path}[${String(index)}]`)
      if (fault !== null) return fault
    }
    return null
  }
  return leafFault(value, node, path)
}

/**
 * Whether `value` is exactly what `schema` describes: every property present, none extra, every
 * leaf of its type and inside its bounds. Never throws.
 */
export function validateAgainstAiSchema(value: unknown, schema: AiSchema): AiSchemaValidation {
  const fault = objectFault(value, schema.properties, '')
  if (fault !== null) return { ok: false, ...fault }
  return isPlainObject(value)
    ? { ok: true, value }
    : { ok: false, violation: 'not-an-object', path: '' }
}

/** A JSON Schema document, as the structured-output wires take it. */
export type AiJsonSchemaDocument = Readonly<Record<string, unknown>>

function leafJsonSchema(leaf: AiSchemaLeaf): AiJsonSchemaDocument {
  switch (leaf.type) {
    case 'string':
      return { type: 'string', maxLength: leaf.maxLength ?? AI_SCHEMA_MAX_STRING }
    case 'enum':
      return { type: 'string', enum: [...leaf.values] }
    case 'integer':
      return { type: 'integer', minimum: leaf.minimum, maximum: leaf.maximum }
    case 'number':
      return { type: 'number', minimum: leaf.minimum, maximum: leaf.maximum }
    case 'boolean':
      return { type: 'boolean' }
  }
}

function nodeJsonSchema(node: AiSchemaNode): AiJsonSchemaDocument {
  if (node.type === 'object') return objectJsonSchema(node.properties)
  if (node.type === 'array') {
    return {
      type: 'array',
      items: nodeJsonSchema(node.items),
      maxItems: node.maxItems ?? AI_SCHEMA_MAX_ITEMS,
    }
  }
  return leafJsonSchema(node)
}

function objectJsonSchema(
  properties: Readonly<Record<string, AiSchemaNode>>,
): AiJsonSchemaDocument {
  return {
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(properties).map(([name, node]) => [name, nodeJsonSchema(node)]),
    ),
    required: Object.keys(properties),
    additionalProperties: false,
  }
}

/** The subset as standard JSON Schema: closed objects, every property required. */
export function toJsonSchema(schema: AiSchema): AiJsonSchemaDocument {
  return objectJsonSchema(schema.properties)
}
