/** What a reader is told of a service: the declaration without what only the hub needs. */
import { z } from 'zod'
import { baseUnitOf, ReadingQuantitySchema } from '../units/quantity.js'
import {
  ServiceActionSchema,
  ServiceArgSchema,
  ServiceAttributionSchema,
  ServiceChoiceSchema,
  ServiceEventSchema,
  ServiceNatureSchema,
  type ServiceAction,
  type ServiceColumn,
  type ServiceDeclaration,
  type ServiceValue,
} from './declaration.js'

export const ServiceValueDescriptorSchema = z.object({
  id: z.string(),
  kind: z.enum(['number', 'boolean', 'enum', 'text']),
  quantity: ReadingQuantitySchema.nullable(),
  /** The base unit a number is answered in; `null` when it has none. */
  unit: z.string().nullable(),
  label: z.string(),
  icon: z.string(),
  nature: ServiceNatureSchema,
  args: z.array(ServiceArgSchema).readonly(),
  whenTrue: z.string().optional(),
  whenFalse: z.string().optional(),
  enumValues: z.array(ServiceChoiceSchema).readonly().optional(),
})
export type ServiceValueDescriptor = z.infer<typeof ServiceValueDescriptorSchema>

export const ServiceColumnDescriptorSchema = z.object({
  id: z.string(),
  kind: z.enum(['number', 'boolean', 'enum', 'text', 'time']),
  quantity: ReadingQuantitySchema.optional(),
  label: z.string(),
  enumValues: z.array(ServiceChoiceSchema).readonly().optional(),
})
export type ServiceColumnDescriptor = z.infer<typeof ServiceColumnDescriptorSchema>

export const ServiceListDescriptorSchema = z.object({
  id: z.string(),
  label: z.string(),
  key: z.string(),
  max: z.number().int(),
  args: z.array(ServiceArgSchema).readonly(),
  columns: z.array(ServiceColumnDescriptorSchema).readonly(),
})

export const ServiceActionDescriptorSchema = ServiceActionSchema.omit({
  feature: true,
  adminOnly: true,
})
  .required({ args: true })
  .extend({
    /** On an item of the house only an administrator runs it. */
    houseAdminOnly: z.boolean(),
  })
export type ServiceActionDescriptor = z.infer<typeof ServiceActionDescriptorSchema>

export const ServiceDescriptorSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  /** What one item is called; `null` when the service has none. */
  itemNoun: z.string().nullable(),
  /** A ref with no item means all of them together. */
  allItems: z.boolean(),
  attribution: ServiceAttributionSchema.nullable(),
  values: z.array(ServiceValueDescriptorSchema).readonly(),
  lists: z.array(ServiceListDescriptorSchema).readonly(),
  events: z.array(ServiceEventSchema).readonly(),
  /** The ones the reader may run on at least one item. */
  actions: z.array(ServiceActionDescriptorSchema).readonly(),
})
export type ServiceDescriptor = z.infer<typeof ServiceDescriptorSchema>

function valueDescriptor(value: ServiceValue): ServiceValueDescriptor {
  const quantity = value.kind === 'number' ? value.quantity : null
  return {
    id: value.id,
    kind: value.kind,
    quantity,
    unit: quantity === null ? null : (baseUnitOf(quantity) ?? null),
    label: value.label,
    icon: value.icon,
    nature: value.nature ?? 'measured',
    args: value.args ?? [],
    ...(value.kind === 'boolean' ? { whenTrue: value.whenTrue, whenFalse: value.whenFalse } : {}),
    ...(value.kind === 'enum' ? { enumValues: value.values } : {}),
  }
}

function columnDescriptor(column: ServiceColumn): ServiceColumnDescriptor {
  return {
    id: column.id,
    kind: column.kind,
    label: column.label,
    ...(column.kind === 'number' ? { quantity: column.quantity } : {}),
    ...(column.kind === 'enum' ? { enumValues: column.values } : {}),
  }
}

function actionDescriptor({
  feature,
  adminOnly: _adminOnly,
  args,
  ...shown
}: ServiceAction): ServiceActionDescriptor {
  return { ...shown, args: args ?? [], houseAdminOnly: feature === undefined }
}

/** The service as a reader is told of it, with the actions `mayRun` lets them have. */
export function describeService(
  service: ServiceDeclaration,
  mayRun: (action: ServiceAction) => boolean = () => true,
): ServiceDescriptor {
  return {
    id: service.id,
    name: service.name,
    icon: service.icon,
    itemNoun: service.item?.noun ?? null,
    allItems: service.item?.all === true,
    attribution: service.attribution ?? null,
    values: service.values.map(valueDescriptor),
    lists: (service.lists ?? []).map((list) => ({
      id: list.id,
      label: list.label,
      key: list.key,
      max: list.max,
      args: list.args ?? [],
      columns: list.columns.map(columnDescriptor),
    })),
    events: service.events ?? [],
    actions: (service.actions ?? []).filter(mayRun).map(actionDescriptor),
  }
}
