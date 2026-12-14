import { z } from 'zod'

/**
 * Who a device says acted on it, as the DEVICE reports it (not who asked the hub:
 * that is the `TransitionActor`). Today one kind: a user of a lock's own user
 * table. Vendor-neutral - a Matter lock, a Home Assistant lock and a Homematic
 * lock all describe the same thing.
 *
 * `userRef` is the lock's own slot, stringified; `null` when the operation had none
 * (a thumb-turn, the app). `name` is frozen when written: a later rename or a reused
 * slot never rewrites history; `null` when the name was not known at that moment.
 * No credential data (a PIN, a template) is ever carried - only its type.
 */
export const DevicePrincipalMethodSchema = z.enum([
  'pin',
  'rfid',
  'fingerprint',
  'finger-vein',
  'face',
  'biometric',
  'manual',
  'remote',
  'auto',
  'schedule',
  'unknown',
])
export type DevicePrincipalMethod = z.infer<typeof DevicePrincipalMethodSchema>

export const DevicePrincipalSchema = z.object({
  kind: z.literal('lock-user'),
  userRef: z.string().nullable(),
  name: z.string().nullable(),
  method: DevicePrincipalMethodSchema,
  /** The native token the method was read from (`keypad`, `credential:pin`), for support. */
  source: z.string(),
})
export type DevicePrincipal = z.infer<typeof DevicePrincipalSchema>
