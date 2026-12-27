/**
 * What a service offers, said once by its addon (planning#1662, D1286): its values, lists, events
 * and actions, in the shapes the device vocabulary already uses (D1050). It is DATA, declared at
 * runtime through `service-source`: a new service needs no release of this package.
 *
 * A device is a thing in a room; a service is something the hub knows (a forecast, an agenda).
 */
import { z } from 'zod'
import { IconKeySchema } from '../device/icon-catalog.js'
import { ReadingQuantitySchema } from '../units/quantity.js'

/** The most parameters a value or a list takes ("tomorrow", "in the next 3 hours"). */
export const SERVICE_VALUE_ARGS_MAX = 2
/** The most parameters an action takes. */
export const SERVICE_ACTION_ARGS_MAX = 8
/** The most rows one list may declare, and one read may answer. */
export const SERVICE_LIST_ROWS_MAX = 100

const ServiceIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
/** `day.rainChance`: dotted words. */
const PartIdSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/)
  .max(64)
const KeySchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/)
  .max(64)
const TextSchema = z.string().min(1).max(200)

/** There is no device here whose chosen quantity `device` could mean. */
const ServiceQuantitySchema = ReadingQuantitySchema.refine((quantity) => quantity !== 'device', {
  message: 'a service names its quantity itself: `device` means nothing here',
})

export const ServiceChoiceSchema = z.object({
  value: z.string().min(1).max(100),
  label: TextSchema,
})
export type ServiceChoice = z.infer<typeof ServiceChoiceSchema>

const ChoicesSchema = z.array(ServiceChoiceSchema).min(1).max(100).readonly()

/** What a parameter may be. The same offers as a device action's open arguments, plus `time`. */
export const ServiceOfferSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('enum'), values: ChoicesSchema }),
  z.object({
    kind: z.literal('number'),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    /** The unit the value is given in. */
    unit: z.string().optional(),
    quantity: ServiceQuantitySchema.optional(),
  }),
  z.object({ kind: z.literal('text') }),
  z.object({ kind: z.literal('boolean') }),
  /** An instant, in milliseconds since the epoch. */
  z.object({ kind: z.literal('time') }),
])
export type ServiceOffer = z.infer<typeof ServiceOfferSchema>

export const ServiceArgSchema = z.object({
  key: KeySchema,
  label: TextSchema,
  offer: ServiceOfferSchema,
  optional: z.boolean().optional(),
})
export type ServiceArg = z.infer<typeof ServiceArgSchema>

const ValueArgsSchema = z.array(ServiceArgSchema).max(SERVICE_VALUE_ARGS_MAX).readonly()

/** Something that was measured, or something that is only expected. */
export const ServiceNatureSchema = z.enum(['measured', 'forecast'])
export type ServiceNature = z.infer<typeof ServiceNatureSchema>

const ValueBase = {
  id: PartIdSchema,
  label: TextSchema,
  icon: IconKeySchema,
  nature: ServiceNatureSchema.optional(),
  args: ValueArgsSchema.optional(),
}

/** One value a service answers. A number says its quantity (`none` for a bare count). */
export const ServiceValueSchema = z.discriminatedUnion('kind', [
  z.object({ ...ValueBase, kind: z.literal('number'), quantity: ServiceQuantitySchema }),
  z.object({
    ...ValueBase,
    kind: z.literal('boolean'),
    whenTrue: TextSchema,
    whenFalse: TextSchema,
  }),
  z.object({ ...ValueBase, kind: z.literal('enum'), values: ChoicesSchema }),
  z.object({ ...ValueBase, kind: z.literal('text') }),
])
export type ServiceValue = z.infer<typeof ServiceValueSchema>

const ColumnBase = { id: KeySchema, label: TextSchema }

export const ServiceColumnSchema = z.discriminatedUnion('kind', [
  z.object({ ...ColumnBase, kind: z.literal('number'), quantity: ServiceQuantitySchema }),
  z.object({ ...ColumnBase, kind: z.literal('boolean') }),
  z.object({ ...ColumnBase, kind: z.literal('enum'), values: ChoicesSchema }),
  z.object({ ...ColumnBase, kind: z.literal('text') }),
  /** An instant, in milliseconds since the epoch. */
  z.object({ ...ColumnBase, kind: z.literal('time') }),
])
export type ServiceColumn = z.infer<typeof ServiceColumnSchema>

export const ServiceListSchema = z.object({
  id: PartIdSchema,
  label: TextSchema,
  /** The field that tells one row from another: a column, or a field of its own. */
  key: KeySchema,
  max: z.number().int().min(1).max(SERVICE_LIST_ROWS_MAX),
  args: ValueArgsSchema.optional(),
  columns: z.array(ServiceColumnSchema).min(1).max(20).readonly(),
})
export type ServiceList = z.infer<typeof ServiceListSchema>

export const ServiceEventSchema = z.object({
  id: PartIdSchema,
  label: TextSchema,
  /** `{item}` stands for the item's name. */
  phrase: TextSchema,
  icon: IconKeySchema,
})
export type ServiceEvent = z.infer<typeof ServiceEventSchema>

export const ServiceActionSchema = z.object({
  id: PartIdSchema,
  label: TextSchema,
  /** `{item}` stands for the item's name, `{<key>}` for an argument. */
  phrase: TextSchema,
  icon: IconKeySchema,
  args: z.array(ServiceArgSchema).max(SERVICE_ACTION_ARGS_MAX).readonly().optional(),
  /**
   * The feature a person must hold to run it. With neither this nor `adminOnly`, a person runs it on
   * an item of their own, and only an administrator on an item of the house.
   */
  feature: z.string().min(1).optional(),
  /** Only an administrator runs it, whatever the item. */
  adminOnly: z.literal(true).optional(),
})
export type ServiceAction = z.infer<typeof ServiceActionSchema>

export const ServiceItemOwnerSchema = z.enum(['house', 'person'])

export const ServiceAttributionSchema = z.object({
  short: TextSchema,
  long: TextSchema,
  url: z.url(),
})
export type ServiceAttribution = z.infer<typeof ServiceAttributionSchema>

interface Named {
  readonly path: readonly (string | number)[]
  readonly ids: readonly string[]
}

interface Phrased {
  readonly path: readonly (string | number)[]
  readonly phrase: string
  readonly known: readonly string[]
}

function duplicatesOf(ids: readonly string[]): readonly string[] {
  return [...new Set(ids.filter((id, at) => ids.indexOf(id) !== at))]
}

function argKeys(args: readonly ServiceArg[] | undefined): readonly string[] {
  return (args ?? []).map((arg) => arg.key)
}

function choiceSets(
  path: readonly (string | number)[],
  args: readonly ServiceArg[] | undefined,
): readonly Named[] {
  return (args ?? []).flatMap((arg, at) =>
    arg.offer.kind === 'enum'
      ? [{ path: [...path, 'args', at, 'offer'], ids: arg.offer.values.map((v) => v.value) }]
      : [],
  )
}

/** A service, as its addon declares it. */
export const ServiceDeclarationSchema = z
  .object({
    id: ServiceIdSchema,
    name: TextSchema,
    icon: IconKeySchema,
    /** The feature a person must hold. Absent: every signed-in person may read it. */
    feature: z.string().min(1).optional(),
    /** Absent: the service is one thing and its refs name no item. */
    item: z
      .object({
        noun: TextSchema,
        owners: z.array(ServiceItemOwnerSchema).min(1).max(2).readonly(),
        /** A ref with no item means all of them together. */
        all: z.literal(true).optional(),
      })
      .optional(),
    /** An answer older than this is no longer believed: it is `null` with `expired`. */
    staleAfterMs: z.number().int().positive(),
    attribution: ServiceAttributionSchema.optional(),
    values: z.array(ServiceValueSchema).max(100).readonly(),
    lists: z.array(ServiceListSchema).max(20).readonly().optional(),
    events: z.array(ServiceEventSchema).max(50).readonly().optional(),
    actions: z.array(ServiceActionSchema).max(50).readonly().optional(),
  })
  .superRefine((service, ctx) => {
    const { values, lists = [], events = [], actions = [] } = service
    const named: readonly Named[] = [
      { path: ['values'], ids: values.map((value) => value.id) },
      { path: ['lists'], ids: lists.map((list) => list.id) },
      { path: ['events'], ids: events.map((event) => event.id) },
      { path: ['actions'], ids: actions.map((action) => action.id) },
      { path: ['item', 'owners'], ids: service.item?.owners ?? [] },
      ...values.flatMap((value, at) => [
        { path: ['values', at, 'args'], ids: argKeys(value.args) },
        ...choiceSets(['values', at], value.args),
        ...(value.kind === 'enum'
          ? [{ path: ['values', at, 'values'], ids: value.values.map((v) => v.value) }]
          : []),
      ]),
      ...lists.flatMap((list, at) => [
        { path: ['lists', at, 'args'], ids: argKeys(list.args) },
        ...choiceSets(['lists', at], list.args),
        { path: ['lists', at, 'columns'], ids: list.columns.map((column) => column.id) },
      ]),
      ...actions.flatMap((action, at) => [
        { path: ['actions', at, 'args'], ids: argKeys(action.args) },
        ...choiceSets(['actions', at], action.args),
      ]),
    ]
    for (const { path, ids } of named) {
      for (const id of duplicatesOf(ids)) {
        ctx.addIssue({ code: 'custom', path: [...path], message: `"${id}" is declared twice` })
      }
    }
    actions.forEach((action, at) => {
      if (action.adminOnly !== true || action.feature === undefined) return
      ctx.addIssue({
        code: 'custom',
        path: ['actions', at],
        message: `"${action.id}" is for administrators only or for a feature, not both`,
      })
    })
    const item = service.item === undefined ? [] : ['item']
    const phrased: readonly Phrased[] = [
      ...events.map((event, at) => ({
        path: ['events', at, 'phrase'],
        phrase: event.phrase,
        known: item,
      })),
      ...actions.map((action, at) => ({
        path: ['actions', at, 'phrase'],
        phrase: action.phrase,
        known: [...item, ...argKeys(action.args)],
      })),
    ]
    for (const { path, phrase, known } of phrased) {
      for (const [, name = ''] of phrase.matchAll(/\{([^}]*)\}/g)) {
        if (known.includes(name)) continue
        ctx.addIssue({
          code: 'custom',
          path: [...path],
          message: `{${name}} stands for nothing: it is neither the item nor an argument`,
        })
      }
    }
  })
export type ServiceDeclaration = z.infer<typeof ServiceDeclarationSchema>

/** Declare a service. Throws, naming every problem, when the declaration does not hold together. */
export function defineService(declaration: ServiceDeclaration): ServiceDeclaration {
  const parsed = ServiceDeclarationSchema.safeParse(declaration)
  if (parsed.success) return parsed.data
  const problems = parsed.error.issues.map(
    (issue) => `${issue.path.map(String).join('.')}: ${issue.message}`,
  )
  throw new Error(`the service "${declaration.id}" is not declared well — ${problems.join('; ')}`)
}
