import { z } from 'zod'
import { defineRecordKinds, type DefinedRecordKind } from '@dominevo/types'

/** What the hub knows of a phone's push relay registration, and whether it still works. */
export const PUSH_STATES = ['active', 'lost'] as const
export type PushState = (typeof PUSH_STATES)[number]
export const PushStateSchema: z.ZodType<PushState> = z.enum(PUSH_STATES)

/**
 * One phone's push registration; the record id is the personal device id. The row has FOUR
 * keychain-backed secrets (D878): the send credential, the APNs token, the call token and the watch call token. The
 * records facade stores each value in the keychain and the row holds a marker. `apnsToken` is kept for
 * diagnostics only, the relay holds the token it sends to. The relay's address is not in the row:
 * it is the hub's constant.
 */
export type PushRegistrationBody = {
  readonly installationId: string
  readonly platform: string
  readonly appId: string
  readonly environment: string
  readonly relayDeviceId: string
  readonly sendCredential?: string | undefined
  readonly pttToken?: string | undefined
  readonly publicKeyJwk: string
  readonly keyFingerprint: string
  readonly previousKeyFingerprint?: string | undefined
  /** iPhone rows only. */
  readonly apnsToken?: string | undefined
  /** Android rows only: the relay holds the phone's call token (D1337). */
  readonly callPush?: boolean | undefined
  readonly voipToken?: string | undefined
  readonly watchVoipToken?: string | undefined
  readonly watchPublicKeyJwk?: string | undefined
  readonly watchKeyFingerprint?: string | undefined
  readonly widgetPush?: boolean | undefined
  readonly liveProtocol?: string | undefined
  readonly state: PushState
  readonly lostReason?: string | undefined
  readonly revokeAttempts?: number | undefined
  readonly registeredAt: number
  readonly updatedAt: number
}
export const PushRegistrationBodySchema: z.ZodType<PushRegistrationBody> = z.object({
  installationId: z.string().min(1),
  platform: z.string().min(1),
  appId: z.string().min(1),
  environment: z.string().min(1),
  relayDeviceId: z.string().min(1),
  sendCredential: z.string().optional().meta({ secret: true }),
  publicKeyJwk: z.string().min(1),
  keyFingerprint: z.string().min(1),
  /** The key before the last rotation; for the log only, the phone's extension keeps the old private half. */
  previousKeyFingerprint: z.string().optional(),
  apnsToken: z.string().optional().meta({ secret: true }),
  callPush: z.boolean().optional(),
  /**
   * The phone's CALL token (D1160). The relay holds the one it sends to; here its presence says
   * the phone can be rung as a system call. Absent: it cannot.
   */
  voipToken: z.string().optional().meta({ secret: true }),
  /** The Watch app's own call token; its wake is sealed for `watchPublicKeyJwk`, not the phone's key. */
  watchVoipToken: z.string().optional().meta({ secret: true }),
  /**
   * RETIRED (planning#1305): nothing writes it any more. It stays declared because the records
   * engine refuses a secret path that stops being secret (records-catalog assertAdditive); dropping
   * it kept the personal-devices runner from starting.
   */
  pttToken: z.string().optional().meta({ secret: true }),
  watchPublicKeyJwk: z.string().optional(),
  watchKeyFingerprint: z.string().optional(),
  /**
   * The relay holds this phone's widget token (planning#1443). A flag, not the token: the hub
   * never sees it. A 410 or 422 for that token clears this and nothing else.
   */
  widgetPush: z.boolean().optional(),
  /** How the phone's live view plays (planning#1756): `hub`, else WebRTC. */
  liveProtocol: z.string().optional(),
  state: PushStateSchema,
  /** Why push was lost; present only while `state` is `lost`. */
  lostReason: z.string().optional(),
  /** Failed revoke attempts so far (network, 5xx, 429); a removal gives up after a bound. */
  revokeAttempts: z.number().int().optional(),
  registeredAt: z.number(),
  updatedAt: z.number(),
})

/**
 * A registration that is for calls and nothing else (D1337): an Android phone. No alert, widget,
 * walkie wake or other push is ever tried for it. Every row written before D1337 is an iPhone's.
 */
export function isCallsOnly(body: Pick<PushRegistrationBody, 'platform'>): boolean {
  return body.platform === 'android'
}

/**
 * `deviceRemoval` is `none` on purpose: the tombstone drives the removal hook, and the hook must
 * still read the credential to revoke the relay device. It deletes the row itself, after the
 * relay answered.
 */
export type PersonalDevicePushRecordKindsMap = {
  readonly 'push-registrations': DefinedRecordKind<z.ZodType<PushRegistrationBody>>
}

export const personalDevicePushRecordKinds: PersonalDevicePushRecordKindsMap = defineRecordKinds({
  'push-registrations': {
    schema: PushRegistrationBodySchema,
    class: 'config',
    writeTrigger:
      'the phone registers for push, updates its token / key / credential, or push is lost; the removal hook deletes it after revoking the relay device',
    device: 'required',
    at: 'none',
    retention: {
      none: 'one row per personal device; it goes only with the device (removal hook) or on unregisterPush, and its secrets are keychain markers that go with it',
    },
    deviceRemoval: 'none',
  },
})
