import { z } from 'zod'
import { KeyedLabelShape } from '../i18n/keyed-label.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
/**
 * How loudly a fault wants the operator. An `error` raises the attention event;
 * a `warning` is shown on the device and opens a warning alert, nothing more.
 */
export const DeviceErrorSeveritySchema = z.enum(['warning', 'error'])
export type DeviceErrorSeverity = z.infer<typeof DeviceErrorSeveritySchema>

/** One fault of a device that can raise several at once. */
export const DeviceFaultSchema = z.object({
  /** The device's own code, as the vendor names it. */
  code: z.string(),
  /** The provider's English words (it owns the vendor vocabulary); `labelKey` names the catalog text. */
  label: z.string(),
  ...KeyedLabelShape,
  severity: DeviceErrorSeveritySchema,
  /**
   * The fault says no more than "the device is not reachable" (now, or once).
   * The device's own offline state tells the same fact, so a consumer that
   * announces both leaves out the later of the two for whoever already received
   * the first. It stays on the device like any other fault.
   */
  statesReachability: z.boolean().optional(),
})
export type DeviceFault = z.infer<typeof DeviceFaultSchema>

/** One kind of fault a device CAN raise: the integration's own declared catalog entry. */
export const DeviceFaultTypeSchema = DeviceFaultSchema.extend({
  /**
   * Whether `acknowledgeFault` can actually clear or confirm this fault on the
   * device. Absent means `false`: a notification never offers a Confirm button
   * for a fault that could only be refused.
   */
  acknowledgeable: z.boolean().optional(),
})
export type DeviceFaultType = z.infer<typeof DeviceFaultTypeSchema>

/**
 * The fault catalog of a device, declared by its integration at runtime (never a
 * code enum). A fault outside the catalog is still published and still matches
 * a rule that names no code.
 */
export const ListFaultTypesInputSchema = z.object({ deviceId: z.number().int().nonnegative() })
export const FaultTypesSchema = z.object({ types: z.array(DeviceFaultTypeSchema) })
export type FaultTypes = z.infer<typeof FaultTypesSchema>

/**
 * Acknowledge or clear ONE fault of a device (a notification's Confirm button).
 *
 * `acknowledged`: the device's integration did what its own vocabulary calls
 * confirming or clearing (a CCU service message acknowledged, a WatchDog alarm
 * reset). `not-active`: the fault is not one the device reports any more, so
 * there is nothing to confirm. `unsupported`: this integration cannot confirm
 * that fault from here (it clears on its own, or the device has no such
 * write). A failed write THROWS: a refusal is never an outcome that looks done.
 */
export const AcknowledgeFaultInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
  faultCode: z.string().min(1),
})
export const AcknowledgeFaultOutcomeSchema = z.enum(['acknowledged', 'not-active', 'unsupported'])
export const AcknowledgeFaultResultSchema = z.object({ outcome: AcknowledgeFaultOutcomeSchema })
export type AcknowledgeFaultOutcome = z.infer<typeof AcknowledgeFaultOutcomeSchema>
export type AcknowledgeFaultResult = z.infer<typeof AcknowledgeFaultResultSchema>

/**
 * The fault a device reports right now. One slice per device.
 *
 * `active` is tri-state: `null` is "the provider has not read it yet" and is
 * never drawn as "no fault" nor as a fault (D315, D393). The provider filters
 * what is not a fault (a completion or reminder code) BEFORE it writes `true`.
 *
 * The cap's name is the key a template reads (`{{ alias.error.label }}`, D1021).
 */
export const ErrorStatusSchema = z.object({
  active: z.boolean().nullable(),
  /** The code of the principal fault; `null` when none (or unknown). */
  code: z.string().nullable(),
  /** The principal fault's words, provider-translated; `null` when none. */
  label: z.string().nullable(),
  severity: DeviceErrorSeveritySchema,
  /** Ms epoch the current fault started; `null` when none or not known. */
  since: z.number().nullable(),
  /** Every fault, for a device that raises several. The principal is the first. */
  faults: z.array(DeviceFaultSchema).optional(),
  /** Ms epoch of the last read the provider made of the fault. */
  lastFetchedAt: z.number(),
})
export type ErrorStatus = z.infer<typeof ErrorStatusSchema>

/** The slice before the provider has read anything: unknown, not "fine". */
export const ERROR_STATUS_COLD: ErrorStatus = {
  active: null,
  code: null,
  label: null,
  severity: 'error',
  since: null,
  lastFetchedAt: 0,
}

export const errorCapability = {
  name: 'error',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  methods: {
    /** The fault codes this device's integration can raise; `[]` when it declares none. */
    listFaultTypes: method(ListFaultTypesInputSchema, FaultTypesSchema, {
      kind: 'query',
      auth: 'protected',
    }),
    /** Confirm or clear one fault the device reports; see {@link AcknowledgeFaultInputSchema}. */
    acknowledgeFault: method(AcknowledgeFaultInputSchema, AcknowledgeFaultResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  status: {
    schema: ErrorStatusSchema,
    kind: 'push',
    empty: ERROR_STATUS_COLD,
    fieldEnums: {
      code: { from: 'method', method: 'listFaultTypes', listKey: 'types', valueKey: 'code' },
    },
  },
  runtimeState: ErrorStatusSchema,
  /**
   * Runtime-state durability: **restored** — the previous observation is what
   * lets the first reading after a restart be a COMPARISON: a fault that was
   * already open must not announce itself a second time.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'restored',
  volatileStateFields: ['lastFetchedAt'],
  /** The fault itself is carried by the attention alerts; no series is recorded. */
  history: 'none',
  vocabulary: {
    noun: 'Fault',
    order: 5265,
    state: [
      {
        kind: 'boolean',
        field: 'active',
        label: 'Fault',
        whenTrue: 'When {device} reports a fault',
        whenFalse: 'When the fault of {device} clears',
        icon: 'triangle-alert',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IErrorProvider = InferProvider<typeof errorCapability>
