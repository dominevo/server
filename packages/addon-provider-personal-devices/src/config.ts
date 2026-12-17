import { z } from 'zod'
import { PersonalDeviceKindSchema } from '@dominevo/types'

/** The optional readings a device can report; each one becomes an accessory child. */
export const PERSONAL_READING_KINDS = [
  'appState',
  'steps',
  'freeStorage',
  'pressure',
  'ambientLight',
] as const
export const PersonalReadingKindSchema = z.enum(PERSONAL_READING_KINDS)
export type PersonalReadingKind = z.infer<typeof PersonalReadingKindSchema>

/**
 * Persisted config of a personal device (the per-device store, D865). `userId` is who registered
 * it; the OWNER the kernel enforces is `deviceManager.setOwner`, and a report is gated on that.
 * `readings` is the set of optional readings seen so far: the accessory children follow it.
 */
export const personalDeviceSchema = z.object({
  installationId: z.string().min(1),
  userId: z.string().min(1),
  kind: PersonalDeviceKindSchema.default('other'),
  model: z.string().default(''),
  osName: z.string().default(''),
  osVersion: z.string().default(''),
  appVersion: z.string().default(''),
  readings: z.array(PersonalReadingKindSchema).default([]),
  /** A watch: the phone it was paired through (planning#1282); null for every other kind. */
  pairedWith: z.number().int().nullable().default(null),
  /** Ms epoch the hub accepted the last report; null = it never reported. */
  lastReportAt: z.number().nullable().default(null),
})
export type PersonalDeviceConfig = z.infer<typeof personalDeviceSchema>

/** Config of a reading accessory: which reading of which personal device. */
export const personalReadingSchema = z.object({
  parentInstallationId: z.string().optional(),
  reading: PersonalReadingKindSchema,
})
export type PersonalReadingConfig = z.infer<typeof personalReadingSchema>
