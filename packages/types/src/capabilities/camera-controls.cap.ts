import { z } from 'zod'
import { HeroToneSchema } from '../device/hero/hero-state.js'
import { IconKeySchema } from '../device/icon-catalog.js'
import { TileThermalSchema } from '../device/tile/tile-schema.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * `camera-controls` — what a phone shows under a notification's live view: the
 * actions a camera LINKS and the devices it links, each with one quick control
 * (planning#1173). Provider: `$hub`, registered in `server/backend/src/main.ts`.
 *
 * It is the whole surface a `share-view` token minted with `control` may reach
 * besides watching: `list` and `run`, and only for the token's own cameras
 * (`share-view-access.ts`). A target is run only when THIS camera links it — an
 * action through the camera's action links (D954), a device through the
 * camera's linked-device set (`device-manager.getLinkedDevices` minus the
 * devices hidden or disabled) — and as the token's SUBJECT: an action through
 * `actions.run` under that user, a device command only when that user may run
 * the vocabulary method on that device.
 *
 * The control of a device is derived from the device vocabulary (D920/D983),
 * not from a list of device types. A control that depends on the current state
 * (unlock a locked door, close an open cover) exists only while the state is
 * KNOWN: an unreadable state is `unknown`, never an invented off (D315, D393),
 * and the entry then has no control.
 *
 * Every refusal is typed and logged with the camera's `deviceId` tag.
 */

/** Why a call was refused. `unavailable` is a failure to serve, never a no. */
export const CameraControlRefusalSchema = z.enum([
  /** The target is not linked to this camera. */
  'not-linked',
  /** The subject user may not run this target. */
  'no-access',
  /** The target could not be read or run now (offline, no provider, failed). */
  'unavailable',
  /**
   * A device credential asked for a lock, cover or siren without stating the phone was unlocked
   * (planning#1285): the hub holds the line the extension's own check cannot.
   */
  'phone-locked',
])
export type CameraControlRefusal = z.infer<typeof CameraControlRefusalSchema>

/**
 * The device families a quick control is derived for. A device that carries several is the first
 * of `lock`, `cover`, `siren`, `climate`, `water-heater`, `switch`, `button`: a thermostat that
 * also carries its power as a `switch` is `climate` (planning#1524).
 */
export const CameraControlFamilySchema = z.enum([
  'switch',
  'lock',
  'cover',
  'siren',
  'button',
  'climate',
  'water-heater',
])
export type CameraControlFamily = z.infer<typeof CameraControlFamilySchema>

/** How the phone draws the control: a toggle, a lock, a press or a one-shot run. */
export const CameraControlKindSchema = z.enum(['toggle', 'lock', 'press', 'run'])
export type CameraControlKind = z.infer<typeof CameraControlKindSchema>

/**
 * The ONE quick control of a device entry. `actionId` is a vocabulary action id (D983), opaque to
 * the phone: it is sent back to `run` as it came.
 *
 * A thermostat's and a water heater's "turn on" is their vocabulary "set mode" action
 * (`climate.mode`, `waterHeater.mode`). The phone names no mode: the hub supplies the mode the
 * power button on the device's own page starts (the last running mode while still listed, else
 * that button's order), the label names it, and both directions are judged again on the state read when the control
 * is run: a state that no longer offers it is refused `unavailable` (planning#1524).
 */
export const CameraControlSchema = z.object({
  kind: CameraControlKindSchema,
  actionId: z.string().min(1),
  /**
   * English, always meaningful on its own: the vocabulary label ("Unlock", "Open"), or
   * "Turn on" / "Turn off" for a thermostat and a water heater, whose vocabulary names the mode.
   */
  label: z.string().min(1),
})
export type CameraControl = z.infer<typeof CameraControlSchema>

/**
 * The state of a device now. `known: false` is unknown, never off. A thermostat and a water
 * heater say their mode as the device reports it (`heat`, `heat_cool`, `eco`), `off` when off.
 */
export const CameraControlStateSchema = z.discriminatedUnion('known', [
  z.object({ known: z.literal(true), value: z.string().min(1) }),
  z.object({ known: z.literal(false) }),
])
export type CameraControlState = z.infer<typeof CameraControlStateSchema>

/**
 * Whether an entry is in the notification's quick controls, and whether it would be
 * without the operator's choice. Present only when `list` was asked `includeHidden`.
 */
export const CameraControlNotificationSchema = z.object({
  shown: z.boolean(),
  /** What the entry would be with no override: an action is shown by default. */
  byDefault: z.boolean(),
})
export type CameraControlNotification = z.infer<typeof CameraControlNotificationSchema>

export const CameraControlActionEntrySchema = z.object({
  kind: z.literal('action'),
  actionId: z.string().min(1),
  name: z.string().min(1),
  /** True when the action declares variables the person would have to fill: the phone opens the app. */
  needsInput: z.boolean(),
  notification: CameraControlNotificationSchema.optional(),
})
export type CameraControlActionEntry = z.infer<typeof CameraControlActionEntrySchema>

export const CameraControlDeviceEntrySchema = z.object({
  kind: z.literal('device'),
  deviceId: z.number().int().nonnegative(),
  name: z.string(),
  family: CameraControlFamilySchema,
  /** The resolved device icon (catalog key): the override, else the role's, else the type's. */
  ik: IconKeySchema,
  state: CameraControlStateSchema,
  /**
   * The tone of the state, from the tile's own table (planning#1414): a chip draws it and stops
   * reading the raw state word. Absent from a hub that predates it; never part of the list's version.
   */
  tone: HeroToneSchema.optional(),
  /**
   * `null` while the state a direction depends on is unknown; for a thermostat or a water heater
   * also when it runs and lists no off mode, or is off and lists no other mode. Turned on, it
   * starts the mode the device page's button starts: the last one it ran, else the first it
   * offers in that button's order.
   */
  control: CameraControlSchema.nullable(),
  /**
   * A thermostat's or a water heater's temperatures, exactly what the device's tile carries
   * (`DeviceTile.thermal`, built by the same function). Absent for any other device, while the
   * device is offline, and from a hub that predates it; never part of the list's version.
   */
  thermal: TileThermalSchema.optional(),
  /** A second tap is required: lock, cover/gate and siren. */
  confirm: z.boolean(),
  /**
   * A lock, a gate, a garage or a motorised door: a phone credential runs it only with `unlocked: true`
   * (`phone-locked` otherwise). Narrower than `confirm`: a plain cover and a siren are not guarded.
   */
  guarded: z.boolean(),
  notification: CameraControlNotificationSchema.optional(),
})
export type CameraControlDeviceEntry = z.infer<typeof CameraControlDeviceEntrySchema>

export const CameraControlEntrySchema = z.discriminatedUnion('kind', [
  CameraControlActionEntrySchema,
  CameraControlDeviceEntrySchema,
])
export type CameraControlEntry = z.infer<typeof CameraControlEntrySchema>

const CameraIdSchema = z.number().int().nonnegative()

export const CameraControlTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('action'), actionId: z.string().min(1) }),
  z.object({
    kind: z.literal('device'),
    deviceId: z.number().int().nonnegative(),
    /** The vocabulary action id of the control the list showed. */
    control: z.string().min(1),
  }),
])
export type CameraControlTarget = z.infer<typeof CameraControlTargetSchema>

export const CameraControlsListResultSchema = z.object({
  entries: z.array(CameraControlEntrySchema),
})
export type CameraControlsListResult = z.infer<typeof CameraControlsListResultSchema>

/**
 * The list a RECIPIENT sees, with the version a notification carries (planning#1438). `version`
 * hashes the STATE-FREE shape of the list (names, icons, families, guards, confirms, inputs and
 * every target id, the camera's own id included) — never a state, never a temperature, never
 * which way a control flips — so it moves only when the structure the phone drew moves.
 */
export const CameraControlsListForResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    entries: z.array(CameraControlEntrySchema),
    version: z.string().min(1),
  }),
  /** The recipient no longer exists or is disabled: they may control nothing. */
  z.object({ status: z.literal('refused'), reason: z.literal('no-access') }),
])
export type CameraControlsListForResult = z.infer<typeof CameraControlsListForResultSchema>

export const CameraControlsHasLinkedResultSchema = z.object({
  /** At least one linked action or linked device the list would offer, whoever asks. */
  linked: z.boolean(),
})
export type CameraControlsHasLinkedResult = z.infer<typeof CameraControlsHasLinkedResultSchema>

export const CameraControlsRunResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok') }),
  z.object({
    status: z.literal('refused'),
    reason: CameraControlRefusalSchema,
  }),
])
export type CameraControlsRunResult = z.infer<typeof CameraControlsRunResultSchema>

export const cameraControlsCapability = {
  name: 'camera-controls',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The camera's linked actions and linked devices, each device with one quick control and its state. */
    list: method(
      z.object({
        deviceId: CameraIdSchema,
        /**
         * Also list the linked devices and actions the operator keeps out of the notification,
         * each entry carrying `notification` (planning#1282). `run` still refuses a hidden target.
         */
        includeHidden: z.boolean().optional(),
      }),
      CameraControlsListResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'query',
        caller: 'required',
      },
    ),
    /**
     * The same list for a named RECIPIENT, plus its state-free `version`. Hub-internal: the
     * notification centre asks it for the user a push is addressed to (the version the push
     * carries) and for the phone's `controls/<dlv>` exchange. Admin-only: the caller names the
     * subject, so only an in-hub addon may.
     */
    listFor: method(
      z.object({ deviceId: CameraIdSchema, userId: z.string().min(1) }),
      CameraControlsListForResultSchema,
      { role: 'baseline', auth: 'admin', kind: 'query' },
    ),
    /**
     * Whether the camera has any linked action or linked device for `list` to offer, before who
     * may see it: what decides if a notification carries a controls reference at all. Read from
     * the same linked set as `list`, so the two never disagree; a device that does not exist or
     * links nothing answers `false`.
     */
    hasLinked: method(z.object({ deviceId: CameraIdSchema }), CameraControlsHasLinkedResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
    }),
    /** Run one linked action or one linked device's control, as the caller. Refusals are typed. */
    run: method(
      z.object({
        deviceId: CameraIdSchema,
        target: CameraControlTargetSchema,
        /**
         * The phone was unlocked when the person tapped. A device credential's call to a control
         * whose entry says `guarded` is refused `phone-locked` unless this is true.
         */
        unlocked: z.boolean().optional(),
      }),
      CameraControlsRunResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        caller: 'required',
      },
    ),
  },
  vocabulary: {
    notOperatorFacing:
      'what a notification shows under a camera: a person taps it, it is not an automation step',
  },
} as const satisfies CapabilityDefinition

export type ICameraControlsProvider = InferProvider<typeof cameraControlsCapability>
