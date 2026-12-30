import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `doorbell-call` — who a doorbell press reaches on their phone, and how (D1160).
 *
 * A per-device list on the device that HAS the `doorbell` cap (the camera, or its button). Each
 * entry names a user (every phone of theirs) or one phone, and a mode:
 *
 *  - `call`: the phone rings as a system call (a call push). The OS forces a call for every call
 *    push, so the phone can never downgrade it: the choice is made here, on the hub.
 *  - `notification`: no call push; the ordinary notification, with the live page when one exists.
 *  - `both`: the call and the notification.
 *
 * An empty list means nobody is reached. The list is config in the provider's per-device store
 * (D865) and its form is derived (D14): the provider only answers `getOptions` / `setSettings`.
 */

export const DOORBELL_CALL_MODES = ['call', 'notification', 'both'] as const
export const DoorbellCallModeSchema = z.enum(DOORBELL_CALL_MODES)
export type DoorbellCallMode = z.infer<typeof DoorbellCallModeSchema>
export const DOORBELL_CALL_DEFAULT_MODE: DoorbellCallMode = 'call'

/** How long a phone rings before the call is missed. */
export const DOORBELL_CALL_RING_MS = 30_000
export const DOORBELL_CALL_MAX_ENTRIES = 50

/** `user:<userId>` is every personal device of that user; `device:<id>` is one personal device. */
export const DoorbellCallRecipientSchema = z
  .string()
  .max(160)
  .regex(/^(?:user:\S.*|device:[1-9][0-9]*)$/)
export type DoorbellCallRecipient = z.infer<typeof DoorbellCallRecipientSchema>

export const DoorbellCallEntrySchema = z.object({
  recipient: DoorbellCallRecipientSchema,
  mode: DoorbellCallModeSchema,
})
export type DoorbellCallEntry = z.infer<typeof DoorbellCallEntrySchema>

/** Someone the list may name, as the form offers it. */
export const DoorbellCallCandidateSchema = z.object({
  recipient: DoorbellCallRecipientSchema,
  label: z.string(),
  /**
   * Whether a `call` entry for this recipient would ring anything right now: a phone that handed
   * over its call token, or a user with at least one such phone. `false` = it would reach nobody
   * as a call, and the form says so. Absent = not known (the read failed): never shown as "no".
   */
  canBeCalled: z.boolean().optional(),
  /**
   * `true`: every phone behind this recipient is registered for calls only (Android, D1337), so a
   * `notification` entry reaches nothing. Absent = no, or not known.
   */
  callsOnly: z.boolean().optional(),
})
export type DoorbellCallCandidate = z.infer<typeof DoorbellCallCandidateSchema>

export const DoorbellCallOptionsSchema = z.object({
  /** False when no camera stands behind this doorbell: an answered call would open nothing. */
  supported: z.boolean(),
  candidates: z.array(DoorbellCallCandidateSchema),
  entries: z.array(DoorbellCallEntrySchema),
})
export type DoorbellCallOptions = z.infer<typeof DoorbellCallOptionsSchema>

export const DoorbellCallSettingsPatchSchema = z.object({
  /** The whole list; absent leaves it as it is. */
  entries: z.array(DoorbellCallEntrySchema).max(DOORBELL_CALL_MAX_ENTRIES).optional(),
})
export type DoorbellCallSettingsPatch = z.infer<typeof DoorbellCallSettingsPatchSchema>

export const doorbellCallCapability = {
  name: 'doorbell-call',
  scope: 'device',
  mode: 'singleton',
  kind: 'wrapper',
  defaultActive: true,
  // Offered wherever a doorbell is, camera or button: no type list.
  bindsWhenDeviceHas: ['doorbell'],
  deviceConfig: {
    ui: { kind: 'derived-form', builderId: 'doorbell-call', tab: 'general' },
  },
  methods: {
    /** Who this doorbell reaches, and who it may reach. */
    getOptions: method(z.object({ deviceId: z.number().int() }), DoorbellCallOptionsSchema, {
      auth: 'admin',
      notOperatorFacing: 'the form data of the doorbell call list — edited on the device page',
    }),
    /** Replace the list of who this doorbell reaches. */
    setSettings: method(
      z.object({
        deviceId: z.number().int(),
        settings: DoorbellCallSettingsPatchSchema,
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'admin',
        notOperatorFacing: 'the doorbell call list — edited on the device page',
      },
    ),
  },
  vocabulary: { noun: 'Doorbell call', order: 5275 },
} as const satisfies CapabilityDefinition

export type IDoorbellCallProvider = InferProvider<typeof doorbellCallCapability>
