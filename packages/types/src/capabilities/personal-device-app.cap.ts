import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { MuteInputSchema } from '../notification/mute.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { DOORBELL_CALL_RING_MS } from './doorbell-call.cap.js'
import { GeoAddressSchema } from './geocoder.cap.js'
import { NotificationFaceSchema, NotificationSchema } from './notification-output.cap.js'
import {
  NC_TEST_MEDIA_KINDS_MAX,
  NcTestMediaKindSchema,
  NcTestMediaRefusalSchema,
} from './notification-rules.cap.js'

/**
 * `personal-device-app` — what the Dominevo app calls about its OWN device (a phone, a tablet,
 * a watch). Every method runs as the caller: the app holds no credential other than the
 * signed-in user's session, so there is no secret and no token here. A device belongs to the
 * user who registered it and to the installation that registered it.
 *
 * The device kind is detected by the app, never picked. Approach and leave are not reported:
 * the app only sends where it is now; a place verdict is derived on the hub.
 */

/** What the app detects about the hardware it runs on. */
export const PERSONAL_DEVICE_KINDS = ['phone', 'tablet', 'e-reader', 'watch', 'other'] as const
export const PersonalDeviceKindSchema = z.enum(PERSONAL_DEVICE_KINDS)
export type PersonalDeviceKind = z.infer<typeof PersonalDeviceKindSchema>

export const PERSONAL_DEVICE_APP_STATES = ['foreground', 'background'] as const
export const PersonalDeviceAppStateSchema = z.enum(PERSONAL_DEVICE_APP_STATES)
export type PersonalDeviceAppState = z.infer<typeof PersonalDeviceAppStateSchema>

export const PERSONAL_DEVICE_LINK_TYPES = ['wifi', 'cellular', 'none'] as const
export const PersonalDeviceLinkTypeSchema = z.enum(PERSONAL_DEVICE_LINK_TYPES)
export type PersonalDeviceLinkType = z.infer<typeof PersonalDeviceLinkTypeSchema>

/** The shortest gap between two accepted reports of one device. */
export const PERSONAL_DEVICE_MIN_REPORT_SPACING_MS = 10_000

const InstallationIdSchema = z.string().min(1).max(128)

export const PersonalDeviceRegisterInputSchema = z.object({
  /** Random id the app generated at install; a reinstall makes a new one. */
  installationId: InstallationIdSchema,
  name: z.string().min(1).max(120),
  kind: PersonalDeviceKindSchema,
  model: z.string().max(120),
  osName: z.string().max(60),
  osVersion: z.string().max(60),
  appVersion: z.string().max(60),
})
export type PersonalDeviceRegisterInput = z.infer<typeof PersonalDeviceRegisterInputSchema>

export const PersonalDeviceRefSchema = z.object({
  deviceId: z.number().int().positive(),
})
export type PersonalDeviceRef = z.infer<typeof PersonalDeviceRefSchema>

/** One of the caller's own devices, for the pick after a reinstall. */
export const PersonalDeviceSummarySchema = z.object({
  deviceId: z.number().int().positive(),
  installationId: z.string(),
  name: z.string(),
  kind: PersonalDeviceKindSchema,
  model: z.string(),
  /** Ms epoch of the last accepted report; null = it never reported. */
  lastReportAt: z.number().nullable(),
  /**
   * `true`: the phone is registered for calls only (Android, D1337). It can be rung and gets no
   * notification. Absent for every other phone, and when the registration could not be read.
   */
  callsOnly: z.boolean().optional(),
})
export type PersonalDeviceSummary = z.infer<typeof PersonalDeviceSummarySchema>

export const PersonalDeviceAdoptInputSchema = z.object({
  deviceId: z.number().int().positive(),
  /** The installation the app runs as now. */
  installationId: InstallationIdSchema,
})
export type PersonalDeviceAdoptInput = z.infer<typeof PersonalDeviceAdoptInputSchema>

export const PersonalDeviceLocationReportSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().optional(),
  heading: z.number().min(0).max(360).optional(),
  speed: z.number().nonnegative().optional(),
  /** Ms epoch the fix was taken on the phone. */
  fixAt: z.number(),
})
export type PersonalDeviceLocationReport = z.infer<typeof PersonalDeviceLocationReportSchema>

export const PersonalDeviceBatteryReportSchema = z.object({
  level: z.number().min(0).max(100),
  charging: z.boolean(),
})
export type PersonalDeviceBatteryReport = z.infer<typeof PersonalDeviceBatteryReportSchema>

export const PersonalDeviceNetworkReportSchema = z.object({
  type: PersonalDeviceLinkTypeSchema,
  ssid: z.string().max(64).optional(),
})
export type PersonalDeviceNetworkReport = z.infer<typeof PersonalDeviceNetworkReportSchema>

/** Optional readings; each becomes an accessory child on the first report that carries it. */
export const PersonalDeviceReadingsSchema = z.object({
  steps: z.number().int().nonnegative().optional(),
  /** Free storage, bytes. */
  freeStorage: z.number().nonnegative().optional(),
  /** Barometric pressure, hPa. */
  pressure: z.number().positive().optional(),
  /** Ambient illuminance, lux. */
  ambientLight: z.number().nonnegative().optional(),
})
export type PersonalDeviceReadings = z.infer<typeof PersonalDeviceReadingsSchema>

/** What the phone's operating system lets the app do with the position. */
export const PERSONAL_DEVICE_POSITION_PERMISSIONS = [
  'always',
  'when-in-use',
  'denied',
  'not-determined',
] as const
export const PersonalDevicePositionPermissionSchema = z.enum(PERSONAL_DEVICE_POSITION_PERMISSIONS)
export type PersonalDevicePositionPermission = z.infer<
  typeof PersonalDevicePositionPermissionSchema
>

/**
 * Whether the phone may report its position while the app is not on screen (planning#1317). Only
 * the phone knows; a phone that never said it is unknown, never "off".
 */
export const PersonalDevicePositionAccessSchema = z.object({
  /** The app can and does report the position in the background. */
  background: z.boolean(),
  permission: PersonalDevicePositionPermissionSchema,
  /** False when the phone gives the app only an approximate position; absent when it cannot tell. */
  precise: z.boolean().optional(),
  /** False when the person chose not to send the position, whatever the phone allows; absent = not said. */
  sent: z.boolean().optional(),
})
export type PersonalDevicePositionAccess = z.infer<typeof PersonalDevicePositionAccessSchema>

/** Most fixes one report may carry. */
export const PERSONAL_DEVICE_MAX_LOCATIONS_PER_REPORT = 500

export const PersonalDeviceReportInputSchema = z.object({
  deviceId: z.number().int().positive(),
  installationId: InstallationIdSchema,
  /** Ms epoch the report was taken on the phone. */
  at: z.number(),
  /**
   * The fixes taken since the last report, oldest first (1..500): a phone that was offline sends
   * its whole trail here. The LAST one is the current position. An array that is not in ascending
   * `fixAt` order is SORTED by the hub (a stable sort, one debug line), never refused: the phone's
   * queue is not worth losing over its order. Each fix is judged on its own (older than the stored
   * one, or ahead of the hub clock: ignored) and lands in the device history at its own `fixAt`.
   */
  locations: z
    .array(PersonalDeviceLocationReportSchema)
    .min(1)
    .max(PERSONAL_DEVICE_MAX_LOCATIONS_PER_REPORT)
    .optional(),
  battery: PersonalDeviceBatteryReportSchema.optional(),
  network: PersonalDeviceNetworkReportSchema.optional(),
  appState: PersonalDeviceAppStateSchema.optional(),
  readings: PersonalDeviceReadingsSchema.optional(),
  /** Absent = this report says nothing about it: the hub keeps what it was last told. */
  positionAccess: PersonalDevicePositionAccessSchema.optional(),
})
export type PersonalDeviceReportInput = z.infer<typeof PersonalDeviceReportInputSchema>

/**
 * Why a report that was understood was not applied. In both cases the phone keeps its fixes and
 * sends them again:
 *  - `too-soon`: within {@link PERSONAL_DEVICE_MIN_REPORT_SPACING_MS} of the last one; nothing of
 *    it was applied;
 *  - `trail-not-recorded`: the device history cannot take the trail NOW (it is starting, or did not
 *    answer). Battery, network and readings WERE applied, the live position was not moved, so the
 *    same fixes are still good on the next report. Never answered for a trail that can never be
 *    recorded (history switched off for the device, fixes older than the stored ones): resending
 *    would change nothing, so that report is accepted.
 */
export const PERSONAL_DEVICE_REPORT_DROP_REASONS = ['too-soon', 'trail-not-recorded'] as const
export const PersonalDeviceReportResultSchema = z.object({
  accepted: z.boolean(),
  /** Set when `accepted` is false. */
  reason: z.enum(PERSONAL_DEVICE_REPORT_DROP_REASONS).optional(),
})
export type PersonalDeviceReportResult = z.infer<typeof PersonalDeviceReportResultSchema>

/** The only APNs environment the public relay accepts (planning#957: production APNs only). */
export const PERSONAL_DEVICE_PUSH_ENVIRONMENTS = ['production'] as const
export const PERSONAL_DEVICE_PUSH_PLATFORMS = ['ios', 'android'] as const

/**
 * The phone's device at the push relay, and the credential that sends to it. The relay's address
 * is not the phone's to name: the hub owns it and tells the phone through `getPushRelayInfo`.
 */
export const PersonalDevicePushRelaySchema = z.object({
  /** The id the relay minted for this installation (a UUID). */
  relayDeviceId: z.string().uuid(),
  /** `rdc_...`, shown once by the relay. The hub stores it in the keychain and never returns it. */
  sendCredential: z.string().min(20).max(200),
})
export type PersonalDevicePushRelay = z.infer<typeof PersonalDevicePushRelaySchema>

const PushPublicKeySchema = z.object({
  /** The phone's RSA public key as JWK text; the private half never leaves the phone. */
  publicKeyJwk: z.string().min(1).max(2000),
  /** `base64url(SHA256(n||e))`: tells the hub and the phone which key is current. */
  keyFingerprint: z.string().min(8).max(128),
})

/**
 * The second token kind of a phone: the one a CALL push goes to. The phone gets it from its
 * call-push registry and gives it to the relay too; the hub keeps its copy in the keychain and
 * reads only whether it is there (a phone without one cannot be rung as a call).
 */
const VoipTokenSchema = z.string().min(1).max(512)

/** The Watch app's own PushKit token and RSA key: its walkie wake is sealed for the WATCH's key. */
export const PersonalDeviceWatchPushSchema = PushPublicKeySchema.extend({
  voipToken: VoipTokenSchema,
})
export type PersonalDeviceWatchPush = z.infer<typeof PersonalDeviceWatchPushSchema>

const RegisterPushFieldsSchema = PushPublicKeySchema.extend({
  deviceId: z.number().int().positive(),
  installationId: InstallationIdSchema,
  /**
   * Absent reads as `ios`. An `android` registration is for CALLS ONLY (D1337): it carries no
   * APNs token, iPhone call token, watch or widget push, and the hub never takes its FCM token.
   */
  platform: z.enum(PERSONAL_DEVICE_PUSH_PLATFORMS).optional(),
  appId: z.string().min(3).max(160),
  environment: z.enum(PERSONAL_DEVICE_PUSH_ENVIRONMENTS),
  /** iPhone only, and required there. Kept for diagnostics; the relay holds the token it uses. */
  apnsToken: z.string().min(1).max(512).optional(),
  /** Android only: the relay holds this phone's call token, so it can be rung. */
  callPush: z.boolean().optional(),
  /** The phone's CALL token, when its build can ring as a system call (see `voipToken` below). */
  voipToken: VoipTokenSchema.optional(),
  /** The independent Watch app's own call token and key; the walkie wake to the watch is sealed for ITS key. */
  watch: PersonalDeviceWatchPushSchema.optional(),
  /**
   * The phone gave the relay its widget token (planning#1443), so the hub may tell the widgets to
   * reload. A flag, not the token: the relay holds the token it sends to. Absent: no widget push.
   */
  widgetPush: z.boolean().optional(),
  relay: PersonalDevicePushRelaySchema,
  /**
   * The app sends `'missing'` when its app-group slot holds no extension credential, or holds
   * one the extension saw answer 401 `expired` or `rotated`. The hub then always mints a fresh
   * one, superseding the previous token (one hour of grace). Absent: the hub mints on a first
   * registration, a reinstall, or when under half the life is left.
   */
  extensionCredential: z.enum(['missing']).optional(),
})

/** What only an iPhone registration may carry. */
const IOS_ONLY_PUSH_FIELDS = ['apnsToken', 'voipToken', 'watch', 'widgetPush'] as const

export const PersonalDeviceRegisterPushInputSchema = RegisterPushFieldsSchema.superRefine(
  (input, ctx) => {
    const refuse = (field: string, message: string): void => {
      ctx.addIssue({ code: 'custom', path: [field], message })
    }
    if (input.platform === 'android') {
      for (const field of IOS_ONLY_PUSH_FIELDS) {
        if (input[field] !== undefined) refuse(field, 'not part of an Android registration')
      }
      return
    }
    if (input.apnsToken === undefined) refuse('apnsToken', 'required for an iPhone')
    if (input.callPush !== undefined) refuse('callPush', 'only for an Android registration')
  },
)
export type PersonalDeviceRegisterPushInput = z.infer<typeof PersonalDeviceRegisterPushInputSchema>

export const PersonalDeviceUpdatePushInputSchema = z.object({
  deviceId: z.number().int().positive(),
  installationId: InstallationIdSchema,
  /** The platform of the registration; when given it must be the stored one. */
  platform: z.enum(PERSONAL_DEVICE_PUSH_PLATFORMS).optional(),
  /** Android only: `true` once the relay holds a call token again, `false` withdraws it. */
  callPush: z.boolean().optional(),
  apnsToken: z.string().min(1).max(512).optional(),
  /** A new call token; `null` withdraws it (the phone can no longer be rung as a call). */
  voipToken: VoipTokenSchema.nullable().optional(),
  /** The watch's token and key; `null` withdraws the watch. */
  watch: PersonalDeviceWatchPushSchema.nullable().optional(),
  /** `true` once the relay holds the phone's widget token; `false` withdraws it. */
  widgetPush: z.boolean().optional(),
  publicKeyJwk: PushPublicKeySchema.shape.publicKeyJwk.optional(),
  keyFingerprint: PushPublicKeySchema.shape.keyFingerprint.optional(),
  /** A rotated send credential (the relay minted a new one). */
  sendCredential: PersonalDevicePushRelaySchema.shape.sendCredential.optional(),
  /**
   * How the phone's live view plays: `'hub'` (the hub's live protocol), `'webrtc'`, or `'auto'` (the
   * hub's word at the time it is opened). Absent keeps what is stored; any other value reads as
   * `'webrtc'`, which is also the default.
   */
  liveProtocol: z.string().max(16).optional(),
})
export type PersonalDeviceUpdatePushInput = z.infer<typeof PersonalDeviceUpdatePushInputSchema>

/** What a phone needs to know before it registers at the relay. */
export const PersonalDevicePushRelayInfoSchema = z.object({
  /** The public relay the hub sends through (https). */
  relayBaseUrl: z.string().url(),
  /** A random id of this hub, made once and kept by the addon; it names nothing about the hub. */
  hubId: z.string().uuid(),
})
export type PersonalDevicePushRelayInfo = z.infer<typeof PersonalDevicePushRelayInfoSchema>

/**
 * The device credential of the phone's native extensions (planning#1285): a token of the one
 * format (D895), sent as `Authorization: Bearer`. Present only on a registration that issued a
 * new one (the first, a reinstall, or a rotation with under half its life left); absent means
 * "keep the one you hold". An older viewer ignores it.
 */
export const PersonalDeviceExtensionCredentialSchema = z.object({
  token: z.string(),
  /** Epoch ms. */
  expiresAt: z.number().int(),
})
export type PersonalDeviceExtensionCredential = z.infer<
  typeof PersonalDeviceExtensionCredentialSchema
>

/**
 * Why a widget reload push to one phone did not leave. The first group means the phone cannot take
 * one now (the caller stops reading for it for a while); the rest are transient or the relay's.
 */
export const PERSONAL_DEVICE_WIDGET_RELOAD_DROPS = [
  'no-registration',
  'push-lost',
  'calls-only',
  'no-widget-push',
  'no-transport',
  'widget-token-dead',
  'no-widget-token',
  'relay-disabled',
  'rate-limited',
  'relay-refused',
  'relay-rejected-payload',
  'relay-failed',
] as const
export type PersonalDeviceWidgetReloadDrop = (typeof PERSONAL_DEVICE_WIDGET_RELOAD_DROPS)[number]

/** The drops after which this phone cannot take a widget reload until something changes. */
export const PERSONAL_DEVICE_WIDGET_RELOAD_UNREACHABLE: readonly PersonalDeviceWidgetReloadDrop[] =
  [
    'no-registration',
    'push-lost',
    'calls-only',
    'no-widget-push',
    'no-transport',
    'widget-token-dead',
    'no-widget-token',
  ]

export const PersonalDeviceReloadWidgetsResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('sent') }),
  z.object({ status: z.literal('dropped'), reason: z.enum(PERSONAL_DEVICE_WIDGET_RELOAD_DROPS) }),
])
export type PersonalDeviceReloadWidgetsResult = z.infer<
  typeof PersonalDeviceReloadWidgetsResultSchema
>

/**
 * What a phone chose for its live view. `auto` follows the hub's word (`liveProtocolDefault`) each
 * time the live view is opened.
 */
export const PERSONAL_DEVICE_LIVE_PROTOCOLS = ['hub', 'webrtc', 'auto'] as const
export type PersonalDeviceLiveProtocol = (typeof PERSONAL_DEVICE_LIVE_PROTOCOLS)[number]

export const PersonalDevicePushResultSchema = z.object({
  ok: z.boolean(),
  extensionCredential: PersonalDeviceExtensionCredentialSchema.optional(),
  /**
   * `registerPush` only: the https base the notification extension loads `push/delivery/<dlv>`
   * and the live grant from (the hub's `publicEndpoint` address role), or `null` while that
   * address is absent or not https. `updatePush` does not re-mint the credential and omits it.
   */
  mediaBase: z.string().nullable().optional(),
  /**
   * `registerPush` of an Android phone only: the registration was taken, for calls only. A hub
   * without Android calls refuses the registration instead.
   */
  callsOnly: z.boolean().optional(),
  /** `updatePush` only: the live protocol now stored for this phone. */
  liveProtocol: z.enum(PERSONAL_DEVICE_LIVE_PROTOCOLS).optional(),
})
export type PersonalDevicePushResult = z.infer<typeof PersonalDevicePushResultSchema>

export const PersonalDeviceUnregisterPushResultSchema = z.object({
  /** True when a push registration existed and is revoked. */
  revoked: z.boolean(),
})
export type PersonalDeviceUnregisterPushResult = z.infer<
  typeof PersonalDeviceUnregisterPushResultSchema
>

/**
 * The media a test push asks for, on both test methods. `mediaKinds` absent or empty is a
 * text-only test, exactly as before these fields existed. With at least one kind,
 * `cameraDeviceId` names the camera the media is taken from, now.
 */
const testPushMediaFields = {
  mediaKinds: z.array(NcTestMediaKindSchema).max(NC_TEST_MEDIA_KINDS_MAX).optional(),
  cameraDeviceId: z.number().int().positive().nullable().optional(),
}

interface TestPushMediaAsk {
  readonly mediaKinds?: readonly string[] | undefined
  readonly cameraDeviceId?: number | null | undefined
}

/** A test that asks for media names the camera. */
function mediaNamesItsCamera(input: TestPushMediaAsk): boolean {
  if (input.mediaKinds === undefined || input.mediaKinds.length === 0) return true
  return typeof input.cameraDeviceId === 'number'
}
const CAMERA_REQUIRED = {
  message: 'cameraDeviceId is required when mediaKinds is not empty',
  path: ['cameraDeviceId'],
}

/**
 * An admin's test push to one phone. The notification is the canonical one, so it may carry
 * attachments, including a `live` page (`{ mediaType: 'live', url: 'https://…' }`).
 */
export const PersonalDeviceSendTestPushInputSchema = z
  .object({
    deviceId: z.number().int().positive(),
    notification: NotificationSchema,
    ...testPushMediaFields,
  })
  .refine(mediaNamesItsCamera, CAMERA_REQUIRED)
export type PersonalDeviceSendTestPushInput = z.infer<typeof PersonalDeviceSendTestPushInputSchema>

/**
 * The owner's test push to their OWN phone: the admin test's input, plus the installation the
 * app runs as (checked when sent). Without a `notification` the hub sends a default one.
 * Media is produced only for a camera the owner may see (every kind is refused `no-access`
 * otherwise).
 */
export const PersonalDeviceSendSelfTestPushInputSchema = z
  .object({
    deviceId: z.number().int().positive(),
    installationId: InstallationIdSchema.optional(),
    notification: NotificationSchema.optional(),
    /**
     * Send the test as if posted to this notification group, so the phone shows the group's face
     * (icon, name, colour). A group that does not exist, or that the caller may not use (an
     * administrator may use any; anyone else only one this phone is a member of), is refused
     * `personal-device.group-not-found`. Absent: the plain test.
     */
    groupId: z.string().min(1).optional(),
    ...testPushMediaFields,
  })
  .refine(mediaNamesItsCamera, CAMERA_REQUIRED)
export type PersonalDeviceSendSelfTestPushInput = z.infer<
  typeof PersonalDeviceSendSelfTestPushInputSchema
>

export const PERSONAL_DEVICE_TEST_CALL_DELAYS = [0, 5, 10, 30] as const
export const PersonalDeviceTestCallDelaySchema = z.union([
  z.literal(0),
  z.literal(5),
  z.literal(10),
  z.literal(30),
])
/** The ring time bounds of a test call, seconds. */
export const PERSONAL_DEVICE_TEST_CALL_MIN_RING_SECONDS = 5
export const PERSONAL_DEVICE_TEST_CALL_MAX_RING_SECONDS = 120

export const PERSONAL_DEVICE_TEST_CALL_END_KINDS = ['withdrawn', 'answered-elsewhere'] as const
export const PersonalDeviceTestCallEndKindSchema = z.enum(PERSONAL_DEVICE_TEST_CALL_END_KINDS)

/**
 * The owner's test CALL on their own phone: the ring a doorbell press sends, for a camera the
 * caller may see. Every field but `deviceId` is optional: no `cameraId` = the first doorbell
 * with a call list the caller may see, else the first camera the caller may see; no
 * `delaySeconds` = now; no `ringSeconds` = the doorbell's ring time; no `end` = the ring runs to
 * its end as an unanswered call. `end.afterSeconds` must be shorter than the ring.
 */
export const PersonalDeviceSendSelfTestCallInputSchema = z
  .object({
    deviceId: z.number().int().positive(),
    installationId: InstallationIdSchema.optional(),
    cameraId: z.number().int().positive().optional(),
    delaySeconds: PersonalDeviceTestCallDelaySchema.optional(),
    ringSeconds: z
      .number()
      .int()
      .min(PERSONAL_DEVICE_TEST_CALL_MIN_RING_SECONDS)
      .max(PERSONAL_DEVICE_TEST_CALL_MAX_RING_SECONDS)
      .optional(),
    end: z
      .object({
        kind: PersonalDeviceTestCallEndKindSchema,
        afterSeconds: z.number().int().min(1),
      })
      .optional(),
  })
  .refine(
    (input) =>
      input.end === undefined ||
      input.end.afterSeconds < (input.ringSeconds ?? DOORBELL_CALL_RING_MS / 1000),
    {
      message:
        'end.afterSeconds must be shorter than the ring time (ringSeconds, else the default)',
      path: ['end', 'afterSeconds'],
    },
  )
export type PersonalDeviceSendSelfTestCallInput = z.infer<
  typeof PersonalDeviceSendSelfTestCallInputSchema
>

export const PERSONAL_DEVICE_TEST_CALL_REFUSALS = [
  'not-own-device',
  'installation-mismatch',
  'rate-limited',
  'no-call-token',
  'camera-not-visible',
  'no-camera',
  'camera-busy',
  'not-ringable',
  'not-sent',
] as const
export const PersonalDeviceTestCallRefusalSchema = z.enum(PERSONAL_DEVICE_TEST_CALL_REFUSALS)
export type PersonalDeviceTestCallRefusal = z.infer<typeof PersonalDeviceTestCallRefusalSchema>

/**
 * `sent`: the ring left now. `scheduled`: it leaves after the delay (`startsAtMs`); a failure
 * after that is logged, not answered. `end` is echoed as given.
 */
export const PersonalDeviceSendSelfTestCallResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('sent'),
    callId: z.string(),
    cameraId: z.number().int().positive(),
    ringSeconds: z.number().int().positive(),
    end: PersonalDeviceSendSelfTestCallInputSchema.shape.end,
  }),
  z.object({
    status: z.literal('scheduled'),
    callId: z.string(),
    cameraId: z.number().int().positive(),
    ringSeconds: z.number().int().positive(),
    startsAtMs: z.number(),
    end: PersonalDeviceSendSelfTestCallInputSchema.shape.end,
  }),
  z.object({
    status: z.literal('refused'),
    reason: PersonalDeviceTestCallRefusalSchema,
    /** Seconds until the next test is allowed, for `rate-limited`. */
    retryAfter: z.number().int().nonnegative().optional(),
    /** The call push's own drop reason, for `not-ringable`. */
    detail: z.string().optional(),
  }),
])
export type PersonalDeviceSendSelfTestCallResult = z.infer<
  typeof PersonalDeviceSendSelfTestCallResultSchema
>

/**
 * Why a requested kind is not on the push: the producer's own refusals, plus what only the
 * sender can know.
 */
export const PERSONAL_DEVICE_TEST_PUSH_MEDIA_REASONS = [
  ...NcTestMediaRefusalSchema.options,
  /** The link was made, then left out so the sealed push fits the relay size limit. */
  'trimmed',
  /** The link was made, but the push itself did not go out (see `status`). */
  'not-sent',
] as const
export const PersonalDeviceTestPushMediaReasonSchema = z.enum(
  PERSONAL_DEVICE_TEST_PUSH_MEDIA_REASONS,
)
export type PersonalDeviceTestPushMediaReason = z.infer<
  typeof PersonalDeviceTestPushMediaReasonSchema
>

/** What became of one requested media kind. */
export const PersonalDeviceTestPushMediaSchema = z.discriminatedUnion('status', [
  z.object({ kind: NcTestMediaKindSchema, status: z.literal('attached') }),
  z.object({
    kind: NcTestMediaKindSchema,
    status: z.literal('refused'),
    reason: PersonalDeviceTestPushMediaReasonSchema,
  }),
])
export type PersonalDeviceTestPushMedia = z.infer<typeof PersonalDeviceTestPushMediaSchema>

export const PERSONAL_DEVICE_TEST_PUSH_STATUSES = [
  'sent',
  'no-registration',
  'push-lost',
  'relay-disabled',
  'rate-limited',
  'refused',
  'not-sendable',
  'failed',
] as const
export const PersonalDeviceSendTestPushResultSchema = z.object({
  status: z.enum(PERSONAL_DEVICE_TEST_PUSH_STATUSES),
  /** Why the relay or the hub did not send, when `status` is not `sent`. */
  reason: z.string().optional(),
  /** True when the plaintext was shrunk to fit the relay's size limit. */
  trimmed: z.boolean().optional(),
  /**
   * One entry per requested media kind, in the order asked. Absent when no media was asked.
   * A refused kind never stops the push: with every kind refused the text still goes out.
   */
  media: z.array(PersonalDeviceTestPushMediaSchema).optional(),
})
export type PersonalDeviceSendTestPushResult = z.infer<
  typeof PersonalDeviceSendTestPushResultSchema
>

/** What one phone mutes: a notifier group, or a category of system notifications. */
export const PersonalDeviceMuteScopeKindSchema = z.enum(['group', 'category'])

/** One thing a phone can mute, and whether it is muted now. */
export const PersonalDeviceMuteScopeSchema = z.object({
  /** A group id or a category id: the key `setGroupMute` takes. */
  scopeId: z.string().min(1),
  kind: PersonalDeviceMuteScopeKindSchema,
  name: z.string(),
  /** The group's look, when it has one. */
  face: NotificationFaceSchema.optional(),
  muted: z.boolean(),
  /** When a timed mute ends (epoch ms); null when forever or not muted. */
  mutedUntil: z.number().nullable(),
})
export type PersonalDeviceMuteScope = z.infer<typeof PersonalDeviceMuteScopeSchema>

export const PersonalDeviceSetGroupMuteInputSchema = z.object({
  deviceId: z.number().int().positive(),
  scopeId: z.string().min(1).max(128),
  mute: MuteInputSchema,
})
/** The mute after the change: `mutedUntil` is when a timed mute ends, null when forever or off. */
export const PersonalDeviceMuteResultSchema = z.object({
  muted: z.boolean(),
  mutedUntil: z.number().nullable(),
})

export type PersonalDeviceSetGroupMuteInput = z.infer<typeof PersonalDeviceSetGroupMuteInputSchema>

/** The prefix of a watch pairing grant: the log redactor masks it by name. */
export const WATCH_PAIRING_GRANT_PREFIX = 'dwp_'
/** How long a pairing grant can be redeemed. */
export const WATCH_PAIRING_TTL_MS = 5 * 60_000
/** The grants one user may hold at once. */
export const WATCH_PAIRING_MAX_LIVE = 3

/** The phone asks for a grant its watch redeems once (planning#1282). Session only, never a device token. */
export const PersonalDeviceCreateWatchPairingInputSchema = z.object({
  /** The caller's own phone the watch is paired with. */
  deviceId: z.number().int().positive(),
  installationId: InstallationIdSchema,
})
export type PersonalDeviceCreateWatchPairingInput = z.infer<
  typeof PersonalDeviceCreateWatchPairingInputSchema
>

export const PersonalDeviceWatchPairingSchema = z.object({
  pairingId: z.string().min(1),
  /** `dwp_` + 32 random bytes, base64url. Shown here once; the hub keeps only its hash. */
  grant: z.string().min(1),
  /** Epoch ms. */
  expiresAt: z.number().int(),
})
export type PersonalDeviceWatchPairing = z.infer<typeof PersonalDeviceWatchPairingSchema>

export const PersonalDeviceCancelWatchPairingInputSchema = z.object({
  pairingId: z.string().min(1),
})
export type PersonalDeviceCancelWatchPairingInput = z.infer<
  typeof PersonalDeviceCancelWatchPairingInputSchema
>

/** The body of `POST /addon/provider-personal-devices/watch/pair`: the grant is in the body only. */
export const WatchPairRedeemBodySchema = z.object({
  grant: z.string().min(1).max(256),
  installationId: InstallationIdSchema,
  name: z.string().min(1).max(120),
  model: z.string().max(120),
  osName: z.string().max(60),
  osVersion: z.string().max(60),
  appVersion: z.string().max(60),
  /** An existing watch of the same owner this pairing takes over; its tokens are revoked. */
  replaceDeviceId: z.number().int().positive().optional(),
})
export type WatchPairRedeemBody = z.infer<typeof WatchPairRedeemBodySchema>

/** The credential block of a watch: the token, when it ends and when to ask for the next. */
export const WatchCredentialSchema = z.object({
  token: z.string(),
  /** Epoch ms. */
  expiresAt: z.number().int(),
  /** Epoch ms: refresh from here on. */
  refreshAfter: z.number().int(),
})
export type WatchCredential = z.infer<typeof WatchCredentialSchema>

/** What a watch learns when it pairs (`201`). */
export const WatchPairResultSchema = z.object({
  deviceId: z.number().int().positive(),
  credential: WatchCredentialSchema,
  hubId: z.string(),
  hubName: z.string(),
  mediaBase: z.object({
    public: z.string().nullable(),
    local: z.string().nullable(),
  }),
})
export type WatchPairResult = z.infer<typeof WatchPairResultSchema>

/** Typed refusals; the call fails with the matching `personal-device.<code>` error. */
export const PERSONAL_DEVICE_ERROR_CODES = [
  'not-found',
  'not-owner',
  'installation-mismatch',
  'installation-in-use',
  'push-not-registered',
  'push-key-invalid',
  'push-relay-invalid',
  'push-platform-mismatch',
  'rate-limited',
  'group-not-found',
  'scope-not-found',
  'not-a-phone',
  'too-many-pairings',
  'pairing-not-found',
  'not-a-session',
  'not-this-device',
] as const
export type PersonalDeviceErrorCode = (typeof PERSONAL_DEVICE_ERROR_CODES)[number]

/** The longest window `listStays` reads. The closed stays are saved (D1250), so it is a month. */
export const PERSONAL_DEVICE_STAYS_MAX_WINDOW_MS = 31 * 24 * 60 * 60 * 1000

/**
 * How the address of a stay was answered: the geocoder's four states, kept apart (D393), plus
 * `pending` (the address pass ran out of time before this stay; the lookup continues and a later
 * call finds it in the geocoder cache).
 */
export const PERSONAL_DEVICE_STAY_ADDRESS_STATES = [
  'found',
  'none',
  'off',
  'failed',
  'pending',
] as const
export const PersonalDeviceStayAddressStateSchema = z.enum(PERSONAL_DEVICE_STAY_ADDRESS_STATES)
export type PersonalDeviceStayAddressState = z.infer<typeof PersonalDeviceStayAddressStateSchema>

/**
 * A time the device stayed in one place, computed from its position history: consecutive fixes
 * within max(75 m, the fix accuracy) of the running centre, held at least five minutes. The
 * location history records no accuracy yet, so the radius is a flat 75 m until it does.
 */
export const StaySchema = z.object({
  /** Ms epoch of the first fix of the stay; the window start when the stay began before it. */
  startMs: z.number(),
  /** Ms epoch the device left; `null` = it is still there (the stay runs to now). */
  endMs: z.number().nullable(),
  /** The centre of the stay, WGS84 decimal degrees. */
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  fixCount: z.number().int().positive(),
  /** The places whose circle contains the centre. */
  placeIds: z.array(z.string()),
  /** The address of the centre; present only when `addressState` is `found`. */
  address: GeoAddressSchema.optional(),
  addressState: PersonalDeviceStayAddressStateSchema,
  /** The stay began before `sinceMs` and was clipped to it. */
  startsBeforeWindow: z.boolean(),
  /** The window ended while the device was still there: `endMs` is the window end, not a departure. */
  endsAfterWindow: z.boolean(),
})
export type Stay = z.infer<typeof StaySchema>

export const PersonalDeviceListStaysInputSchema = z
  .object({
    deviceId: z.number().int().positive(),
    sinceMs: z.number(),
    untilMs: z.number(),
    /** The language the addresses are written in (`en`, `it`). */
    locale: z.string().min(2).max(16).default('en'),
  })
  .refine((input) => input.untilMs > input.sinceMs, {
    message: 'untilMs must be after sinceMs',
    path: ['untilMs'],
  })
  .refine((input) => input.untilMs - input.sinceMs <= PERSONAL_DEVICE_STAYS_MAX_WINDOW_MS, {
    message: 'the window is at most 31 days',
    path: ['untilMs'],
  })
export type PersonalDeviceListStaysInput = z.infer<typeof PersonalDeviceListStaysInputSchema>

export const PersonalDeviceListStaysResultSchema = z.object({
  stays: z.array(StaySchema),
  /** The history cut the position trail to its newest points: older stays of the window may be missing. */
  truncated: z.boolean(),
})
export type PersonalDeviceListStaysResult = z.infer<typeof PersonalDeviceListStaysResultSchema>

export const PersonalDeviceGetMovementInputSchema = PersonalDeviceRefSchema.extend({
  /** The language the address of the last stay is written in (`en`, `it`). */
  locale: z.string().min(2).max(16).default('en'),
})
export type PersonalDeviceGetMovementInput = z.infer<typeof PersonalDeviceGetMovementInputSchema>

/**
 * Where the device is, against its stays: `at-stay` (the current fix is inside the last stay),
 * `moving` (it is outside it: `fromStay` is the last stay it left, `sinceMs` when it left, both
 * `null` when it has none in the last 24 h) or `unknown` (no fix in the history).
 */
export const PersonalDeviceMovementSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('at-stay'), stay: StaySchema }),
  z.object({
    state: z.literal('moving'),
    fromStay: StaySchema.nullable(),
    sinceMs: z.number().nullable(),
  }),
  z.object({ state: z.literal('unknown') }),
])
export type PersonalDeviceMovement = z.infer<typeof PersonalDeviceMovementSchema>

export const personalDeviceAppCapability = {
  name: 'personal-device-app',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Register the caller's device for this installation. Idempotent per (installation, user). */
    register: method(PersonalDeviceRegisterInputSchema, PersonalDeviceRefSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** The caller's own registered devices. */
    listMine: method(z.object({}), z.array(PersonalDeviceSummarySchema), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Take over one of the caller's own devices from a new installation (after a reinstall). */
    adopt: method(PersonalDeviceAdoptInputSchema, PersonalDeviceRefSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** Send what the device knows now. The caller must own the device and run its installation. */
    report: method(PersonalDeviceReportInputSchema, PersonalDeviceReportResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** The relay address and the hub's anonymous id, which the phone needs to register at the relay. */
    getPushRelayInfo: method(z.object({}), PersonalDevicePushRelayInfoSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
      systemCaller: true,
    }),
    /** Store the phone's push relay registration and its public key. Owner, same installation. */
    registerPush: method(PersonalDeviceRegisterPushInputSchema, PersonalDevicePushResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** A new APNs token, public key or send credential of an existing push registration. */
    updatePush: method(PersonalDeviceUpdatePushInputSchema, PersonalDevicePushResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * The live protocol one phone chose (`updatePush`), for the addon that builds the live view it
     * opens from a notification. `webrtc` when it chose none or has no push registration.
     */
    getLiveProtocol: method(
      z.object({ deviceId: z.number().int().positive() }),
      z.object({ liveProtocol: z.enum(PERSONAL_DEVICE_LIVE_PROTOCOLS) }),
      { role: 'admin', auth: 'admin', kind: 'query' },
    ),
    /**
     * Tell one phone's widgets to reload (planning#1443): a silent push of the `widgets` type to
     * the token the phone registered for them. Server-internal: the device-tiles watch calls it
     * through the provider, so no user and no device credential can. It carries only the phone,
     * never a reason or a payload; what changed is not told to the relay.
     */
    reloadWidgets: method(
      z.object({ deviceId: z.number().int().positive() }),
      PersonalDeviceReloadWidgetsResultSchema,
      { role: 'admin', auth: 'admin', kind: 'mutation', internal: true },
    ),
    /** Stop pushing to this phone: revoke its relay device and forget the credential. */
    unregisterPush: method(PersonalDeviceRefSchema, PersonalDeviceUnregisterPushResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
    /**
     * Admin only: seal and send one test notification to one phone's push registration.
     * With `mediaKinds`, the media of `cameraDeviceId` is taken now and attached as links;
     * the answer lists each kind in `media`. A gif or a video makes the call take 5 to 15 s.
     * Camera media goes only to a phone whose owner may see that camera (`no-access`
     * otherwise, and for a phone with no readable owner); an administrator's phone gets it.
     */
    sendTestPush: method(
      PersonalDeviceSendTestPushInputSchema,
      PersonalDeviceSendTestPushResultSchema,
      {
        role: 'admin',
        auth: 'admin',
        kind: 'mutation',
        access: 'create',
      },
    ),
    /**
     * The owner's test of their own phone: the same send as `sendTestPush`, for the device's
     * owner only and rate-limited per user and device (refused as `personal-device.rate-limited`
     * with `retryAfter` seconds). Media as in `sendTestPush`, only for a camera the owner may
     * see (`no-access` otherwise); allow 5 to 15 s when a gif or a video is asked.
     */
    sendSelfTestPush: method(
      PersonalDeviceSendSelfTestPushInputSchema,
      PersonalDeviceSendTestPushResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        access: 'create',
        caller: 'required',
      },
    ),
    /**
     * The owner's test CALL on their own phone, through the ring path of a real doorbell press
     * (call push, CallKit), for a camera the caller may see; answering opens that camera's live
     * with two-way audio. Rate-limited with the same bucket as `sendSelfTestPush`; a refusal that
     * could never ring (owner, installation, camera, phone, call token) spends no slot;
     * `camera-busy` and `not-sent` are found after the slot is spent. A refusal is answered as
     * `status: 'refused'` with a typed `reason`, never thrown. `end.kind: 'withdrawn'` goes on the
     * wire as cancel reason `timeout` (the phone has no other withdraw); an unanswered test call
     * sends the real missed-call notification to the tester's phone only. A real doorbell press
     * on the same camera ends a ringing test call and rings normally.
     */
    sendSelfTestCall: method(
      PersonalDeviceSendSelfTestCallInputSchema,
      PersonalDeviceSendSelfTestCallResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        access: 'create',
        caller: 'required',
      },
    ),
    /**
     * The groups this phone is a member of, and the categories of system notifications, each with
     * this phone's mute of it. The phone's owner or an admin.
     */
    listMyGroups: method(PersonalDeviceRefSchema, z.array(PersonalDeviceMuteScopeSchema), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Mute, snooze or unmute one group or category for this phone only. The phone's owner or an admin. */
    setGroupMute: method(PersonalDeviceSetGroupMuteInputSchema, PersonalDeviceMuteResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * Mint a one-shot grant a watch redeems at `POST /addon/provider-personal-devices/watch/pair`.
     * The caller's own phone, a signed-in session only (a device credential is refused
     * `personal-device.not-a-session`), at most three live grants per user, five minutes each.
     */
    createWatchPairing: method(
      PersonalDeviceCreateWatchPairingInputSchema,
      PersonalDeviceWatchPairingSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        access: 'create',
        caller: 'required',
      },
    ),
    /** Withdraw a pending grant. The user who made it. */
    cancelWatchPairing: method(
      PersonalDeviceCancelWatchPairingInputSchema,
      z.object({ cancelled: z.boolean() }),
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        access: 'delete',
        caller: 'required',
      },
    ),
    /**
     * The stays of the device in a window (at most 31 days), oldest first, with their address and the
     * places they fall in. A closed stay is saved with its address; the open one is computed on
     * request. The device's owner or an admin.
     */
    listStays: method(PersonalDeviceListStaysInputSchema, PersonalDeviceListStaysResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
      timeoutMs: 60_000,
    }),
    /** Whether the device is at its last stay or moving on from it ("Moving, from X, N min ago"). */
    getMovement: method(PersonalDeviceGetMovementInputSchema, PersonalDeviceMovementSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
      timeoutMs: 60_000,
    }),
    /** Remove the device. Its owner or an admin. */
    unregister: method(PersonalDeviceRefSchema, z.object({ removed: z.boolean() }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition

export type IPersonalDeviceAppProvider = InferProvider<typeof personalDeviceAppCapability>
