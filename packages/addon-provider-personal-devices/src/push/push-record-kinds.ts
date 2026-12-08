import { z } from 'zod'
import { defineRecordKinds } from '@dominevo/types'

/** What the hub knows of a phone's push relay registration, and whether it still works. */
export const PUSH_STATES = ['active', 'lost'] as const
export const PushStateSchema = z.enum(PUSH_STATES)
export type PushState = z.infer<typeof PushStateSchema>

/**
 * One phone's push registration; the record id is the personal device id. The send credential
 * is the row's ONE keychain-backed secret (D878): the records facade stores the value in the
 * keychain and the row holds a marker. `apnsToken` is kept for diagnostics only, the relay holds
 * the token it sends to.
 */
export const PushRegistrationBodySchema = z.object({
  installationId: z.string().min(1),
  platform: z.string().min(1),
  appId: z.string().min(1),
  environment: z.string().min(1),
  relayBaseUrl: z.string().min(1),
  relayDeviceId: z.string().min(1),
  sendCredential: z.string().optional().meta({ secret: true }),
  publicKeyJwk: z.string().min(1),
  keyFingerprint: z.string().min(1),
  /** The key before the last rotation; for the log only, the phone's extension keeps the old private half. */
  previousKeyFingerprint: z.string().optional(),
  apnsToken: z.string().meta({ secret: true }),
  state: PushStateSchema,
  /** Why push was lost; present only while `state` is `lost`. */
  lostReason: z.string().optional(),
  registeredAt: z.number(),
  updatedAt: z.number(),
})
export type PushRegistrationBody = z.infer<typeof PushRegistrationBodySchema>

/**
 * `deviceRemoval` is `none` on purpose: the tombstone drives the removal hook, and the hook must
 * still read the credential to revoke the relay device. It deletes the row itself, after the
 * relay answered.
 */
export const personalDevicePushRecordKinds = defineRecordKinds({
  'push-registrations': {
    schema: PushRegistrationBodySchema,
    class: 'config',
    writeTrigger:
      'the phone registers for push, updates its token / key / credential, or push is lost; the removal hook deletes it after revoking the relay device',
    device: 'required',
    at: 'none',
    retention: {
      none: 'one row per personal device; it goes only with the device (removal hook) or on unregisterPush, and its send credential is a keychain marker that goes with it',
    },
    deviceRemoval: 'none',
  },
})
