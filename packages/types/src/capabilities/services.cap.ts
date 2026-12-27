import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { LocaleSchema } from '../i18n/locales.js'
import { ServiceDescriptorSchema } from '../service/describe.js'
import {
  SERVICE_READ_BATCH_MAX,
  ServiceArgsSchema,
  ServiceListAnswerSchema,
  ServiceListRefSchema,
  ServiceValueAnswerSchema,
  ServiceValueRefSchema,
} from '../service/refs.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `services` (planning#1662, D1286): the ONE door to what every service of the hub knows. A
 * widget, a dashboard and an automation name `{ service, item, value }` and read it here; no
 * reader knows a service by name.
 *
 * - The caller is the signed session, never an input field. A person reads the house's items and
 *   their own, of the services whose feature they hold. Another person's item answers
 *   `not-visible`, exactly like one that does not exist, to an administrator too.
 * - An addon's own call carries no person: it reads the house's items alone (`systemCaller`), and
 *   it runs nothing. An administrator's token is not a person either: the house's items alone.
 * - A device credential, a share link and any other token are refused with FORBIDDEN.
 * - An action is run by who holds its feature; without one, an item of the house is for
 *   administrators. Every run is logged: who, which service and action, how it ended.
 * - The door STORES nothing: every read asks the service, which keeps its own cache. Read again
 *   at `freshUntilMs`, or when `service.changed` says so.
 */

export const ServiceItemSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  owner: z.enum(['house', 'mine']),
  timeZone: z.string().optional(),
})
export type ServiceItem = z.infer<typeof ServiceItemSchema>

export const ServiceCatalogSchema = z.object({
  services: z.array(ServiceDescriptorSchema).readonly(),
  /** `false`: an addon did not answer, so a service that is missing is not known, not absent. */
  complete: z.boolean(),
  /** For administrators: the addons that did not answer. Empty for everybody else. */
  unavailable: z.array(z.string()).readonly(),
})
export type ServiceCatalog = z.infer<typeof ServiceCatalogSchema>

export const ServiceItemsAnswerSchema = z.object({
  /** `null` = not known (see `reason`); an empty list = there are none. */
  items: z.array(ServiceItemSchema).readonly().nullable(),
  reason: z.enum(['not-visible', 'read-failed']).optional(),
})
export type ServiceItemsAnswer = z.infer<typeof ServiceItemsAnswerSchema>

export const ServiceRunRefusalSchema = z.enum([
  /** The service or the item is unknown to the hub, or not this caller's. */
  'not-visible',
  /** The item is theirs to see, the action is not theirs to run. */
  'not-allowed',
  'item-removed',
  /** No such action, or no item where one is needed. */
  'no-binding',
  /** An argument is missing, unknown or not one of those offered. */
  'invalid-args',
  /** The service answered no; `message` says why when it told. */
  'refused',
  /** The service did not answer: it may or may not have done it. */
  'failed',
])
export type ServiceRunRefusal = z.infer<typeof ServiceRunRefusalSchema>

export const ServiceRunResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('done') }),
  z.object({
    status: z.literal('refused'),
    reason: ServiceRunRefusalSchema,
    message: z.string().optional(),
  }),
])
export type ServiceRunResult = z.infer<typeof ServiceRunResultSchema>

export const ServiceUsageSchema = z.object({
  kind: z.enum(['automation', 'notification-rule']),
  name: z.string(),
})
export type ServiceUsage = z.infer<typeof ServiceUsageSchema>

export const servicesCapability = {
  name: 'services',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The services the caller may use, and what each one offers. */
    describe: method(z.object({ locale: LocaleSchema.optional() }), ServiceCatalogSchema, {
      auth: 'protected',
      caller: 'required',
      systemCaller: true,
      role: 'baseline',
    }),
    /** The house's items of a service, and the caller's own. */
    listItems: method(
      z.object({ service: z.string().min(1), locale: LocaleSchema.optional() }),
      ServiceItemsAnswerSchema,
      { auth: 'protected', caller: 'required', systemCaller: true, role: 'baseline' },
    ),
    /** Several values at once: one answer per ref, in the same order. */
    read: method(
      z.object({ refs: z.array(ServiceValueRefSchema).max(SERVICE_READ_BATCH_MAX) }),
      z.object({ answers: z.array(ServiceValueAnswerSchema).readonly() }),
      { auth: 'protected', caller: 'required', systemCaller: true, role: 'baseline' },
    ),
    /** The rows of one list, bounded in number and in bytes. */
    readList: method(z.object({ ref: ServiceListRefSchema }), ServiceListAnswerSchema, {
      auth: 'protected',
      caller: 'required',
      systemCaller: true,
      role: 'baseline',
    }),
    /** Run one action of a service. A person or an administrator's token, never an addon on its own. */
    run: method(
      z.object({
        service: z.string().min(1),
        item: z.string().min(1).optional(),
        actionId: z.string().min(1),
        args: ServiceArgsSchema.optional(),
      }),
      ServiceRunResultSchema,
      {
        kind: 'mutation',
        access: 'create',
        auth: 'protected',
        caller: 'required',
        role: 'baseline',
      },
    ),
    /** The automations and notification rules that name a house item, by name. */
    usage: method(
      z.object({ service: z.string().min(1), item: z.string().min(1).optional() }),
      z.array(ServiceUsageSchema).readonly(),
      { auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type IServicesProvider = InferProvider<typeof servicesCapability>
