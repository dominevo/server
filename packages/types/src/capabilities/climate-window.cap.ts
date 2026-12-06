import { z } from 'zod'
import { DeviceType } from '../device/device-type.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import type { CapabilityCustomizeSpec } from './customize-spec.js'

/**
 * climate-window — what the operator keeps for a climate about its window
 * contacts: which contact devices count as "the window" and after how many
 * minutes of running with one open an alert is raised. Both live per device
 * (D865) in core-blocks; nothing is written onto the contact or the climate.
 *
 * The contacts are chosen by the operator, never linked on their own (D356).
 * `windowAlertMinutes` is the Customize `config` target; the contacts list is
 * read by the climate-window watcher through `getWindowContacts`.
 */

/** Minutes a climate may run next to an open contact before the alert; the default. */
export const CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT = 45

/** The most contacts one climate links. */
export const CLIMATE_WINDOW_CONTACTS_MAX = 16

export const WindowAlertMinutesSchema = z.number().int().min(1)
export type WindowAlertMinutes = z.infer<typeof WindowAlertMinutesSchema>

export const WindowContactsSchema = z
  .array(z.number().int().positive())
  .max(CLIMATE_WINDOW_CONTACTS_MAX)
export type WindowContacts = z.infer<typeof WindowContactsSchema>

export const ClimateWindowMinutesResultSchema = z.object({ minutes: WindowAlertMinutesSchema })
export type ClimateWindowMinutesResult = z.infer<typeof ClimateWindowMinutesResultSchema>

export const ClimateWindowContactsResultSchema = z.object({ contactIds: WindowContactsSchema })
export type ClimateWindowContactsResult = z.infer<typeof ClimateWindowContactsResultSchema>

const deviceInput = z.object({ deviceId: z.number().int().nonnegative() })

const CLIMATE_WINDOW_DEVICE_TYPES = [DeviceType.Climate] as const

const climateWindowCustomize = {
  version: 1,
  targets: [
    {
      id: 'window-alert-minutes',
      cardinality: 'config',
      vocabulary: { cap: 'climate-window' },
      deviceTypes: CLIMATE_WINDOW_DEVICE_TYPES,
      apply: 'add',
      readMethod: 'getWindowAlertMinutes',
      writeMethod: 'setWindowAlertMinutes',
    },
  ],
} as const satisfies CapabilityCustomizeSpec

export const climateWindowCapability = {
  name: 'climate-window',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Minutes the climate may run with a linked contact open before the alert (default 45). */
    getWindowAlertMinutes: method(deviceInput, ClimateWindowMinutesResultSchema, {
      auth: 'protected',
    }),
    /** Set that threshold; below 1 is refused by the input. */
    setWindowAlertMinutes: method(
      deviceInput.extend({ minutes: WindowAlertMinutesSchema }),
      ClimateWindowMinutesResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** The contact devices the operator linked to this climate. */
    getWindowContacts: method(deviceInput, ClimateWindowContactsResultSchema, {
      auth: 'protected',
    }),
    /** Replace the linked contacts (duplicates collapse, order kept). */
    setWindowContacts: method(
      deviceInput.extend({ contactIds: WindowContactsSchema }),
      ClimateWindowContactsResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  customize: climateWindowCustomize,
  vocabulary: {
    notOperatorFacing:
      'the per-climate window contacts and alert threshold — authored in the Customize tab, read by the climate window watcher',
  },
} as const satisfies CapabilityDefinition

export type IClimateWindowProvider = InferProvider<typeof climateWindowCapability>
