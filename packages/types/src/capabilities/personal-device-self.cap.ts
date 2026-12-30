import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import {
  WalkieOkSchema,
  WalkieReleaseInputSchema,
  WalkieSetDndInputSchema,
  WalkieStartInputSchema,
  WalkieStartResultSchema,
  WalkieTargetsInputSchema,
  WalkieTargetsResultSchema,
} from '../walkie/walkie-protocol.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `personal-device-self` — the few calls a personal device makes about ITSELF with its own device
 * credential (planning#1305): the walkie-talkie and the answer or decline of a ring. The pass of a
 * ring (`callPass`) is the one method a device credential does not get: it has `call-live` for it. A credential
 * is granted a capability whole, so these live apart from `personal-device-app` (registration,
 * adoption, push, pairing): a phone's or a watch's credential holds this cap and nothing of that
 * one. Every method names a `deviceId`; a call from a device credential is refused
 * `personal-device.not-this-device` unless that id is the device the credential is bound to.
 * A signed-in session keeps the owner check alone.
 */

/** The id of a ring: it ends up in a route on the phone, so it is a plain token. */
export const PersonalDeviceCallIdSchema = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)

/** What a phone says about a ring it received: it answered it, or it declined it. */
export const PersonalDeviceCallReplyInputSchema = z.object({
  deviceId: z.number().int().positive(),
  installationId: z.string().min(1).max(128),
  callId: PersonalDeviceCallIdSchema,
})
export type PersonalDeviceCallReplyInput = z.infer<typeof PersonalDeviceCallReplyInputSchema>

export const PersonalDeviceCallReplyResultSchema = z.object({
  /** False when the hub no longer holds that ring (it ended, or was answered elsewhere). */
  known: z.boolean(),
})
export type PersonalDeviceCallReplyResult = z.infer<typeof PersonalDeviceCallReplyResultSchema>

/** Why the pass of a doorbell call was not given. */
export const PersonalDeviceCallPassRefusalSchema = z.enum([
  /** Not this installation's device, or the call is not (or no longer) its to open. */
  'unknown',
  'no-access',
  'camera-gone',
  'camera-disabled',
  /** A precondition could not be read, or the pass could not be minted: ask again. */
  'unavailable',
])
export type PersonalDeviceCallPassRefusal = z.infer<typeof PersonalDeviceCallPassRefusalSchema>

/** The pass of one doorbell call (D1336), as `GET call-live/<callId>` answers it. */
export const PersonalDeviceCallPassResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    /** The camera of the call. */
    deviceId: z.number().int().positive(),
    talk: z.boolean(),
    /** A live-view token of that camera; it ends with the call. */
    token: z.string(),
    /** Epoch ms. */
    expiresAt: z.number().int(),
    /** The hub's public endpoint, when it has one. */
    hubBase: z.string().optional(),
  }),
  z.object({ status: z.literal('refused'), reason: PersonalDeviceCallPassRefusalSchema }),
])
export type PersonalDeviceCallPassResult = z.infer<typeof PersonalDeviceCallPassResultSchema>

export const personalDeviceSelfCapability = {
  name: 'personal-device-self',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * Walkie-talkie: who the caller's device may talk to, and its own do-not-disturb.
     *
     * See planning#1305.
     */
    walkieTargets: method(WalkieTargetsInputSchema, WalkieTargetsResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Take the floor on one device or group: wakes the receivers and returns where to send audio. */
    walkieStart: method(WalkieStartInputSchema, WalkieStartResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** Give the floor back (idempotent). */
    walkieRelease: method(WalkieReleaseInputSchema, WalkieOkSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** The caller's device refuses (or accepts again) walkie wakes; senders see it unavailable. */
    setWalkieDnd: method(WalkieSetDndInputSchema, WalkieOkSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** This phone answered a ring: every other phone ringing for it stops ("answered elsewhere"). */
    answerCall: method(PersonalDeviceCallReplyInputSchema, PersonalDeviceCallReplyResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * This phone declined a ring; the ring ends when every phone declined. From the phone that
     * answered the call it hangs up: its pass ends.
     */
    declineCall: method(PersonalDeviceCallReplyInputSchema, PersonalDeviceCallReplyResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * The live view of a ringing or answered call, for the signed-in app: a home reached over plain
     * http cannot use the device credential. Never answers the call. Only a person who signed in
     * themselves is served.
     */
    callPass: method(PersonalDeviceCallReplyInputSchema, PersonalDeviceCallPassResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition

export type IPersonalDeviceSelfProvider = InferProvider<typeof personalDeviceSelfCapability>
