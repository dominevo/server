import { DeviceDetailSchema } from '../device/tile/detail-schema.js'
import { z } from 'zod'
import { IconKeySchema } from '../device/icon-catalog.js'
import { LocaleSchema } from '../i18n/locales.js'
import { DeviceTileSchema, TileRefSchema } from '../device/tile/tile-schema.js'
import { TileActionIdSchema, TileValueActionIdSchema } from '../device/tile/tile-vocabulary.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * `device-tiles` — the tile of a device or of an action a camera links, the one
 * wire shape every small surface draws: the notification's controls, the watch,
 * widgets, the lock screen (planning#1282). Provider: `$hub`, registered in
 * `server/backend/src/main.ts`.
 *
 * A tile is the hero model projected (`projectDeviceTile`): the hub never takes a
 * cap, a method or arguments from a client. `run` names the tile and one of its
 * actions; the hub rebuilds the model, checks the tile still offers the action
 * (`stale` otherwise), resolves the model's own call, checks the subject and
 * runs it. Every text on the wire is rendered in the caller's `locale`
 * (default `en`: the server holds no user language).
 *
 * Authority, per call: the ownership gate and `view` on the device for a person who
 * is not an admin; for a camera's linked tile also that THIS camera links it
 * (`not-linked`); a device credential on a guarded tile needs `unlocked: true`
 * (`phone-locked`). Every refusal is typed and logged with the device's `deviceId`.
 */

/** Why `run` did not run the action. `unavailable` is a failure to serve, never a no. */
export const TileRunRefusalSchema = z.enum([
  /** The target is not linked to this camera. */
  'not-linked',
  /** The subject may not see or run this. */
  'no-access',
  /** A device credential asked for a guarded tile without stating the phone was unlocked. */
  'phone-locked',
  /** The tile does not offer this action now: the client drew an old tile. */
  'stale',
  /** The value is outside what the control takes. */
  'invalid-value',
  /** The device or the action could not be read or run now. */
  'unavailable',
])
export type TileRunRefusal = z.infer<typeof TileRunRefusalSchema>

const DeviceIdSchema = z.number().int().nonnegative()

/**
 * A read that may answer "nothing changed": a client sends the `revision` it was last given as
 * `ifChangedSince` and is told `{ unchanged: true }` while it would be given the same answer.
 * The revision is a token over what the answer says: the ordered refs, the locale and every
 * field of each tile. A tile unlinked, hidden, lost to the caller, given another icon, or read
 * in another locale therefore changes it.
 */
export const TilesChangedSinceSchema = z.string().min(1).max(128).optional()

export const DeviceTilesResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    tiles: z.array(DeviceTileSchema),
    /** What the client sends back as `ifChangedSince`. Opaque. */
    revision: z.string(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type DeviceTilesResult = z.infer<typeof DeviceTilesResultSchema>

/** One entry per requested device, in order; `null` = unknown, not visible, or unreadable. */
export const DeviceTilesBatchResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    tiles: z.array(DeviceTileSchema.nullable()),
    revision: z.string(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type DeviceTilesBatchResult = z.infer<typeof DeviceTilesBatchResultSchema>

/** One device's whole hero; `detail` is `null` = unknown, not visible, or unreadable. */
export const DeviceDetailResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    detail: DeviceDetailSchema.nullable(),
    revision: z.string(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type DeviceDetailResult = z.infer<typeof DeviceDetailResultSchema>

export const TileLocationSchema = z.object({
  /** The room id, else its name. */
  id: z.string(),
  name: z.string(),
  /** The operator's room icon (an icon-catalog key); `map-pin` when none was picked. */
  icon: IconKeySchema,
  deviceIds: z.array(DeviceIdSchema),
})
export type TileLocation = z.infer<typeof TileLocationSchema>

/** What a small surface lists: the caller's cameras, its other devices, and the rooms with their devices. */
export const TileSectionsSchema = z.object({
  cameras: z.array(DeviceIdSchema),
  devices: z.array(DeviceIdSchema),
  locations: z.array(TileLocationSchema),
})
export type TileSections = z.infer<typeof TileSectionsSchema>

export const TileRunResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    /** The tile after the command settled; `null` when it could not be read again. */
    tile: DeviceTileSchema.nullable(),
    /** A lock or cover still moving: the client reads the tile again shortly. */
    pending: z.boolean(),
  }),
  z.object({ status: z.literal('refused'), reason: TileRunRefusalSchema }),
])
export type TileRunResult = z.infer<typeof TileRunResultSchema>

const localeField = LocaleSchema.optional()

export const deviceTilesCapability = {
  name: 'device-tiles',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The tiles of many devices in one call, in request order. */
    getTiles: method(
      z.object({
        deviceIds: z.array(DeviceIdSchema).max(64),
        ifChangedSince: TilesChangedSinceSchema,
        locale: localeField,
      }),
      DeviceTilesBatchResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * The whole hero of one device — facts, badges, every row and its controls — for a detail
     * screen of a small surface. Same visibility and view-only rules as `getTiles`.
     */
    getDetail: method(
      z.object({
        deviceId: DeviceIdSchema,
        ifChangedSince: TilesChangedSinceSchema,
        locale: localeField,
      }),
      DeviceDetailResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * The tiles a camera shows in its notification: the linked actions then the linked
     * devices, in stored order. `notification` is on each tile only with `includeHidden`.
     */
    getCameraTiles: method(
      z.object({
        deviceId: DeviceIdSchema,
        includeHidden: z.boolean().optional(),
        ifChangedSince: TilesChangedSinceSchema,
        locale: localeField,
      }),
      DeviceTilesResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /** The cameras, the other devices and the rooms the caller may see, as ids. */
    listSections: method(z.object({}), TileSectionsSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Run one action of a tile as the caller. `deviceId` is the tile's `authority`. */
    run: method(
      z.object({
        deviceId: DeviceIdSchema,
        ref: TileRefSchema,
        action: z.union([TileActionIdSchema, TileValueActionIdSchema]),
        /** The level, speed, position, setpoint or mode of a value action. */
        value: z.union([z.number(), z.string()]).optional(),
        /**
         * The phone was unlocked when the person tapped. A device credential's call to a
         * tile that says `guarded` is refused `phone-locked` unless this is true.
         */
        unlocked: z.boolean().optional(),
        locale: localeField,
      }),
      TileRunResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'mutation', caller: 'required' },
    ),
    /**
     * Run one control of a device's DETAIL (`getDetail`) as the caller: same guards, same
     * refusals as `run`. A toggle takes `on` / `off`, a slider or number a number, a picker or
     * text a string.
     */
    runControl: method(
      z.object({
        deviceId: DeviceIdSchema,
        controlId: z.string().min(1),
        value: z.union([z.number(), z.string()]).optional(),
        /** As for `run`: a device credential's call on a guarded device needs `true`. */
        unlocked: z.boolean().optional(),
        locale: localeField,
      }),
      TileRunResultSchema,
      { role: 'baseline', auth: 'protected', kind: 'mutation', caller: 'required' },
    ),
  },
  vocabulary: {
    notOperatorFacing:
      'what a small surface draws and taps (notification, watch, widget): a person taps it, it is not an automation step',
  },
} as const satisfies CapabilityDefinition

export type IDeviceTilesProvider = InferProvider<typeof deviceTilesCapability>
