import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { LocaleSchema } from '../i18n/locales.js'
import { SERVICE_LIST_ROWS_MAX, ServiceDeclarationSchema } from '../service/declaration.js'
import {
  SERVICE_READ_BATCH_MAX,
  ServiceArgsSchema,
  ServiceFreshnessSchema,
  ServiceReasonSchema,
} from '../service/refs.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `service-source` (planning#1662, D1286): what an addon implements to offer a service. One
 * provider per addon, written with `serviceSource(defineService({ … }), handlers)`.
 *
 * Its only reader is the hub's `services` door (`scripts/check-service-source-one-reader.ts`),
 * which decides who may see what BEFORE a source is asked; a call from an addon or from another node
 * is refused (`door-only.ts`). `forUserId` is that decision, never a
 * client's word: the source answers the house's items and that person's, nobody else's.
 *
 * A source announces a change with `EventCategory.ServiceChanged`. The event carries no value: it
 * only wakes readers. It does not name an item of one person: `item: null` stands for it.
 */

const ForUserId = z.string().min(1).nullable()

/** One place, one calendar, one account of a service. */
export const SourceServiceItemSchema = z.object({
  /** Opaque and stable: minted by the service, never a name. */
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200).nullable(),
  /** `null` = the house's. */
  ownerUserId: ForUserId,
  timeZone: z.string().min(1).optional(),
})
export type SourceServiceItem = z.infer<typeof SourceServiceItemSchema>

export const ServiceSourceItemsSchema = z.object({
  items: z.array(SourceServiceItemSchema),
  /** Items somebody removed, so what still names one can say so. */
  removed: z.array(z.object({ id: z.string().min(1).max(200), ownerUserId: ForUserId })),
})
export type ServiceSourceItems = z.infer<typeof ServiceSourceItemsSchema>

const ItemField = z.string().min(1).nullable()

export const SourceValueRefSchema = z.object({
  item: ItemField,
  value: z.string().min(1),
  args: ServiceArgsSchema,
})
export type SourceValueRef = z.infer<typeof SourceValueRefSchema>

export const SourceListRefSchema = z.object({
  item: ItemField,
  list: z.string().min(1),
  args: ServiceArgsSchema,
  limit: z.number().int().min(1).max(SERVICE_LIST_ROWS_MAX),
})
export type SourceListRef = z.infer<typeof SourceListRefSchema>

export const SourceValueAnswerSchema = ServiceFreshnessSchema.extend({
  /** The question, as it was asked: an answer to another one is thrown away. */
  ref: SourceValueRefSchema,
  /** A number is in its quantity's base unit. */
  value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
  reason: ServiceReasonSchema.optional(),
})
export type SourceValueAnswer = z.infer<typeof SourceValueAnswerSchema>

export const SourceListAnswerSchema = ServiceFreshnessSchema.extend({
  ref: SourceListRefSchema,
  rows: z
    .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]).nullable()))
    .nullable(),
  reason: ServiceReasonSchema.optional(),
})
export type SourceListAnswer = z.infer<typeof SourceListAnswerSchema>

export const ServiceRunAnswerSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('done') }),
  z.object({ status: z.literal('refused'), message: z.string().max(500).optional() }),
])
export type ServiceRunAnswer = z.infer<typeof ServiceRunAnswerSchema>

export const serviceSourceCapability = {
  name: 'service-source',
  scope: 'system',
  mode: 'collection',
  internal: true,
  mount: { kind: 'skip' },
  methods: {
    /** The services this addon offers, with their texts in the asked language. */
    describe: method(
      z.object({ locale: LocaleSchema.optional() }),
      z.array(ServiceDeclarationSchema).readonly(),
      { auth: 'admin' },
    ),
    /** The house's items and those of `forUserId`. A failed read THROWS: empty means none. */
    listItems: method(
      z.object({
        service: z.string().min(1),
        forUserId: ForUserId,
        locale: LocaleSchema.optional(),
      }),
      ServiceSourceItemsSchema,
      { auth: 'admin' },
    ),
    /** One answer per ref, in the same order. */
    read: method(
      z.object({
        service: z.string().min(1),
        forUserId: ForUserId,
        refs: z.array(SourceValueRefSchema).max(SERVICE_READ_BATCH_MAX),
      }),
      z.object({ answers: z.array(SourceValueAnswerSchema) }),
      { auth: 'admin' },
    ),
    /** The rows of one list, at most `limit`. */
    readList: method(
      z.object({ service: z.string().min(1), forUserId: ForUserId, ref: SourceListRefSchema }),
      SourceListAnswerSchema,
      { auth: 'admin' },
    ),
    /** Run one action, for the house or for one person. */
    run: method(
      z.object({
        service: z.string().min(1),
        forUserId: ForUserId,
        item: ItemField,
        actionId: z.string().min(1),
        args: ServiceArgsSchema,
      }),
      ServiceRunAnswerSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition

export type IServiceSourceProvider = InferProvider<typeof serviceSourceCapability>
