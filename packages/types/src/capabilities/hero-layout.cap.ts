import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { HeroModelSchema, HeroRowIdSchema } from '../device/hero/hero-model.js'
import { HeroRowModelSchema } from '../device/hero/hero-row.js'
import { HeroCallSchema, HeroConfirmSchema } from '../device/hero/hero-model.js'
import { LocaleSchema } from '../i18n/locales.js'
import {
  DEVICE_TILES_MAX,
  DeviceTileSchema,
  TILE_CALL_REFUSALS,
  TileRequestSchema,
} from '../device/tile/tile-schema.js'
import { HeroTileChoiceOptionsSchema, TileChoiceSchema } from '../device/tile/tile-choice.js'
import { DeviceDetailSchema } from '../device/tile/detail-schema.js'
import { TileActionIdSchema, TileValueActionIdSchema } from '../device/tile/tile-vocabulary.js'

/**
 * hero-layout — what a device's hero says (D1023). Read-only: the FIXED
 * layouts live in `@dominevo/types` and nothing here stores or edits one.
 * `getHeroModel` builds the pure model from the device's bindings and its
 * cap slices, so the admin UI and the viewer draw the same answer; `getLayout`
 * names the rows a device type carries.
 */

const heroInput = z.object({
  deviceId: z.number().int().nonnegative(),
  /**
   * Whether the caller may act on the device; absent = may. When false the model
   * lists what the caller must hide in `gated`. The actuating methods stay
   * guarded on their own: this only shapes what is drawn.
   */
  canActuate: z.boolean().optional(),
})

/** A list's most rows in one call; a longer list is read in pages. */
export const HERO_ROW_MODELS_MAX = 500

const rowModelsInput = z.object({
  deviceIds: z.array(z.number().int().nonnegative()).max(HERO_ROW_MODELS_MAX),
  /** As `canActuate` of `getHeroModel`; absent = may. */
  canActuate: z.boolean().optional(),
})

export const HeroLayoutRowsSchema = z.object({
  type: z.string(),
  rows: z.array(HeroRowIdSchema),
})
export type HeroLayoutRows = z.infer<typeof HeroLayoutRowsSchema>

const tilesInput = z.object({
  items: z.array(TileRequestSchema).max(DEVICE_TILES_MAX),
  /** As `canActuate` of `getHeroModel`; absent = may. */
  canActuate: z.boolean().optional(),
  /** The language every text of the tile is rendered in. */
  locale: LocaleSchema,
})

const tileCallInput = z.object({
  deviceId: z.number().int().nonnegative(),
  canActuate: z.boolean().optional(),
  /**
   * The device whose stored tile choice applies (planning#1420): a container drawn as its primary child
   * keeps the choice on the container, and the tile, the detail and the call all read it from there.
   * Absent = the device itself.
   */
  choiceFrom: z.number().int().nonnegative().optional(),
  /** The caller's OWN choice (planning#1543): it wins, field by field, over the stored one. */
  ownChoice: TileChoiceSchema.optional(),
  action: z.union([TileActionIdSchema, TileValueActionIdSchema]),
  value: z.union([z.number(), z.string()]).optional(),
  locale: LocaleSchema,
})

/** The call a tile action runs, taken from the model as it is now, with the tile it was offered on. */
export const TileCallResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    call: HeroCallSchema,
    confirm: HeroConfirmSchema.nullable(),
    tile: DeviceTileSchema,
  }),
  z.object({ status: z.literal('refused'), reason: z.enum(TILE_CALL_REFUSALS) }),
])
export type TileCallResult = z.infer<typeof TileCallResultSchema>

export const heroLayoutCapability = {
  name: 'hero-layout',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** `null` = the device is unknown to the registry (never an empty hero). */
    getHeroModel: method(heroInput, HeroModelSchema.nullable(), {
      auth: 'protected',
      role: 'baseline',
      // The Where row of a personal device is the owner's (or an administrator's): the router hands
      // the session's caller on, and a call that holds none (an addon, the system) is drawn without it.
      caller: 'required',
      systemCaller: true,
    }),
    /**
     * The list rows of many devices in ONE call, projected from the same model as
     * the hero. One entry per requested id, in order. `null` has two meanings, both
     * "no row": the registry does not know the device, or reading it failed (the
     * provider logs that, tagged). It is never an empty row.
     */
    getRowModels: method(rowModelsInput, z.array(HeroRowModelSchema.nullable()), {
      auth: 'protected',
      role: 'baseline',
    }),
    /**
     * The tiles of many devices in ONE call, built from the same data as the top section of the
     * device page. One entry per request, in order; `null` = the device is unknown or reading it
     * failed.
     *
     * See planning#1282.
     */
    getTiles: method(tilesInput, z.array(DeviceTileSchema.nullable()), {
      auth: 'protected',
      role: 'baseline',
    }),
    /**
     * The whole hero of one device for a small surface — facts, badges and every row with its
     * controls, in the caller's language (`projectDeviceDetail`). `null` = unknown or unreadable.
     */
    getDetail: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        canActuate: z.boolean().optional(),
        /** {@link tileCallInput}'s `choiceFrom`: the detail is drawn with the same choice as the tile. */
        choiceFrom: z.number().int().nonnegative().optional(),
        /** {@link tileCallInput}'s `ownChoice`. */
        ownChoice: TileChoiceSchema.optional(),
        locale: LocaleSchema,
      }),
      DeviceDetailSchema.nullable(),
      // As `getHeroModel`: the caller decides whether a personal device's Where row is drawn.
      { auth: 'protected', role: 'baseline', caller: 'required', systemCaller: true },
    ),
    /**
     * What a tile action RUNS: the model's own call, never one a client names. `stale` = the tile
     * does not offer the action now; `invalid-value` = the value is outside what the control takes.
     */
    resolveTileCall: method(tileCallInput, TileCallResultSchema, {
      auth: 'protected',
      role: 'baseline',
    }),
    /**
     * What a DETAIL control runs (`getDetail` row control id): the model's own call, as for
     * `resolveTileCall`. A toggle takes `on` / `off`; `stale` = the control is not offered now.
     */
    resolveControlCall: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        canActuate: z.boolean().optional(),
        controlId: z.string().min(1),
        value: z.union([z.number(), z.string()]).optional(),
        /** {@link tileCallInput}'s `choiceFrom`. */
        choiceFrom: z.number().int().nonnegative().optional(),
        /** {@link tileCallInput}'s `ownChoice`. */
        ownChoice: TileChoiceSchema.optional(),
        locale: LocaleSchema,
      }),
      TileCallResultSchema,
      { auth: 'protected', role: 'baseline' },
    ),
    /**
     * What a picker needs to choose a device's primary value and controls (planning#1420). Server-internal:
     * the checks (who asks, the caller may see the device, what they may run of `controlCalls`) are
     * `deviceTiles.getTileChoice`'s and `getOwnTileChoiceOptions`'s, so this is never mounted on the router.
     */
    getTileChoiceOptions: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        /** The device whose stored choice is read; absent = `deviceId` (a container's own choice). */
        choiceFrom: z.number().int().nonnegative().optional(),
        canActuate: z.boolean().optional(),
        locale: LocaleSchema,
      }),
      HeroTileChoiceOptionsSchema.nullable(),
      { auth: 'admin', internal: true },
    ),
    /**
     * The fixed rows of a kind: the type, refined by the role (a heater is a switch).
     *
     * See D1033.
     */
    getLayout: method(
      z.object({
        deviceType: z.string(),
        role: z.string().nullable().optional(),
      }),
      HeroLayoutRowsSchema,
      {
        auth: 'protected',
        role: 'baseline',
      },
    ),
  },
  vocabulary: {
    notOperatorFacing: 'the device hero model — read-only data the UI draws, never actuated',
  },
} as const satisfies CapabilityDefinition

export type IHeroLayoutProvider = InferProvider<typeof heroLayoutCapability>
