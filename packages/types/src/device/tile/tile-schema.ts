/**
 * The wire shape of a device TILE (planning#1282, `v: 1`).
 *
 * A tile is a hero model reduced to what a small surface draws. The same shape
 * exists twice: {@link DeviceTileDraft}, as the pure projection writes it (every
 * text a `Phrase`), and {@link DeviceTile}, as it travels (every text a
 * {@link TileText} rendered in the CALLER's locale: a watch has no hero catalog).
 *
 * Declared as interfaces, like `HeroAction`: a second inferred copy of a schema
 * this wide pushes the capability's type past what the compiler can print (TS7056).
 */
import { z } from 'zod'
import type { Phrase } from '../../i18n/phrase.js'
import { IconKeySchema, type IconKey } from '../icon-catalog.js'
import { HeroToneSchema, type HeroTone } from '../hero/hero-state.js'
import {
  TileActionIdSchema,
  TileAnimationSchema,
  TileConfirmSchema,
  TileGlyphKeySchema,
  TileKindSchema,
  TileShapeSchema,
  type TileActionId,
  type TileAnimation,
  type TileConfirm,
  type TileGlyphKey,
  type TileKind,
  type TileShape,
} from './tile-vocabulary.js'

/** The version a client checks before it draws a tile. */
export const DEVICE_TILE_VERSION = 1

/** A text on the tile wire: the catalog reference, its values, and the words in the caller's language. */
export interface TileText {
  readonly key: string
  readonly params: Readonly<Record<string, string>>
  readonly text: string
}
export const TileTextSchema: z.ZodType<TileText> = z.object({
  key: z.string(),
  params: z.record(z.string(), z.string()),
  text: z.string(),
})

/** One tile is a device, or an action the operator linked to a camera. */
export type TileRef =
  | { readonly kind: 'device'; readonly deviceId: number }
  | { readonly kind: 'action'; readonly actionId: string }
export const TileRefSchema: z.ZodType<TileRef> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('device'), deviceId: z.number().int() }),
  z.object({ kind: z.literal('action'), actionId: z.string() }),
])

/** What a tile's button does, on either side of the wire (`T` = the text type). */
export interface TileActionOf<T> {
  readonly id: TileActionId
  readonly label: T
  /** Ask before running it. */
  readonly confirm: TileConfirm | null
  /** The device wants a code the tile cannot carry: the client opens the app instead of running it. */
  readonly needsInput: boolean
  /** Runs on the client (a snapshot), never through `run`. */
  readonly local: boolean
}
export type TileAction = TileActionOf<TileText>
export type TileActionDraft = TileActionOf<Phrase>
export const TileActionSchema: z.ZodType<TileAction> = z.object({
  id: TileActionIdSchema,
  label: TileTextSchema,
  confirm: TileConfirmSchema.nullable(),
  needsInput: z.boolean(),
  local: z.boolean(),
})

export interface TileModeOptionOf<T> {
  readonly value: string
  readonly label: T
}

/** A second control of a tile. `null` value = the device has not reported it. */
export type TileSecondaryOf<T> =
  | {
      readonly type: 'level'
      readonly value: number | null
      readonly step: number
    }
  | {
      readonly type: 'speed'
      readonly value: number | null
      readonly steps: number | null
    }
  | {
      readonly type: 'position'
      readonly value: number | null
      readonly canStop: boolean
    }
  | {
      readonly type: 'setpoint'
      readonly value: number | null
      readonly unit: '°C' | '°F'
      readonly min: number
      readonly max: number
      readonly step: number
    }
  | {
      readonly type: 'modes'
      readonly current: string | null
      readonly options: readonly TileModeOptionOf<T>[]
    }
export type TileSecondary = TileSecondaryOf<TileText>
export type TileSecondaryDraft = TileSecondaryOf<Phrase>

const percent = z.number().min(0).max(100).nullable()
export const TileSecondarySchema: z.ZodType<TileSecondary> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('level'),
    value: percent,
    step: z.number().int().min(1).max(100),
  }),
  z.object({
    type: z.literal('speed'),
    value: percent,
    steps: z.number().int().nullable(),
  }),
  z.object({
    type: z.literal('position'),
    value: percent,
    canStop: z.boolean(),
  }),
  z.object({
    type: z.literal('setpoint'),
    value: z.number().nullable(),
    unit: z.enum(['°C', '°F']),
    min: z.number(),
    max: z.number(),
    step: z.number(),
  }),
  z.object({
    type: z.literal('modes'),
    current: z.string().nullable(),
    options: z
      .array(z.object({ value: z.string(), label: TileTextSchema }))
      .min(1)
      .max(8),
  }),
])

/** `true` when a caller of this kind of surface is not told more than the tile says. */
export interface TileNotification {
  readonly shown: boolean
  readonly byDefault: boolean
}
export const TileNotificationSchema: z.ZodType<TileNotification> = z.object({
  shown: z.boolean(),
  byDefault: z.boolean(),
})

/**
 * What a running device is doing now (a program, a cycle, a job): present only while the device
 * runs, so a surface listing "what is running" filters on its presence. Not text: a countdown is
 * drawn from `endsAt`, in the viewer's own clock.
 */
export interface TileActivity {
  readonly running: true
  /** Ms epoch the run ends. A run with no end clock carries no activity at all. */
  readonly endsAt: number
  /** 0..1 when the device reports progress; absent = unknown (a level of 0 reads as unknown). */
  readonly progress?: number
}
export const TileActivitySchema: z.ZodType<TileActivity> = z.object({
  running: z.literal(true),
  endsAt: z.number(),
  progress: z.number().gt(0).max(1).optional(),
})

export interface DeviceTileOf<T> {
  readonly v: typeof DEVICE_TILE_VERSION
  readonly ref: TileRef
  /** The device `run()` is called with: the camera for a linked action, else the tile's own device. */
  readonly authority: number
  readonly kind: TileKind
  readonly role: string
  /** The grid default of this kind (`TILE_SHAPE_OF_KIND`); a surface may draw any size anyway. */
  readonly shape: TileShape
  readonly state: string
  readonly tone: HeroTone
  readonly animation: TileAnimation
  readonly glyph: TileGlyphKey
  readonly icon: IconKey
  /** The icon is the operator's own pick, not the kind's. */
  readonly iconOverridden: boolean
  readonly name: string
  readonly stateText: T
  readonly value: T | null
  readonly stateAssumed: boolean
  /** `null` for an unknown or offline tile, or when the caller may not act. */
  readonly primary: TileActionOf<T> | null
  /** The primary exists but the model gates it: the tile is read-only, not broken. */
  readonly primaryGated: boolean
  readonly secondary: readonly TileSecondaryOf<T>[]
  /** Lock, gate or garage cover, alarm: a tile a phone-held credential may not drive while the phone is locked. */
  readonly guarded: boolean
  /** The device can be talked to (an `intercom` binding): a surface draws a mic only when true. */
  readonly talk: boolean
  /**
   * The hero of the same device offers its remote (`remote.open`). A flag, not a tile action: opening
   * the remote changes no state and is a client navigation, so `run` has nothing to run for it.
   */
  readonly remote?: true
  readonly notification?: TileNotification
  /** Present only while the device is running something. */
  readonly activity?: TileActivity
  /**
   * Present only on a tile that stands in for a container: the container whose choice it was drawn
   * with. Hand it back as `choiceFrom` on `getDetail`, `run` and `runControl`.
   */
  readonly choiceFrom?: number
  /** Ms epoch of the last state change, not of the read. */
  readonly at: number
}
export type DeviceTile = DeviceTileOf<TileText>
export type DeviceTileDraft = DeviceTileOf<Phrase>

export const DeviceTileSchema: z.ZodType<DeviceTile> = z.object({
  v: z.literal(DEVICE_TILE_VERSION),
  ref: TileRefSchema,
  authority: z.number().int(),
  kind: TileKindSchema,
  role: z.string(),
  shape: TileShapeSchema,
  state: z.string(),
  tone: HeroToneSchema,
  animation: TileAnimationSchema,
  glyph: TileGlyphKeySchema,
  icon: IconKeySchema,
  iconOverridden: z.boolean(),
  name: z.string(),
  stateText: TileTextSchema,
  value: TileTextSchema.nullable(),
  stateAssumed: z.boolean(),
  primary: TileActionSchema.nullable(),
  primaryGated: z.boolean(),
  secondary: z.array(TileSecondarySchema).max(2),
  guarded: z.boolean(),
  talk: z.boolean(),
  remote: z.literal(true).optional(),
  notification: TileNotificationSchema.optional(),
  activity: TileActivitySchema.optional(),
  choiceFrom: z.number().int().nonnegative().optional(),
  at: z.number(),
})

/** The most tiles one request carries. */
export const DEVICE_TILES_MAX = 64

/** One tile asked of the hero projection: the device, and what only the caller's pass knows about it. */
export interface TileRequest {
  readonly deviceId: number
  readonly ref: TileRef
  readonly authority: number
  readonly iconOverride?: IconKey | undefined
  readonly notification?: TileNotification | undefined
  /**
   * The device whose stored tile choice applies (planning#1420): a container drawn as its primary
   * child keeps the choice on the container. Absent = the device itself.
   */
  readonly choiceFrom?: number | undefined
  /**
   * A linked action's own name and whether it asks for input: an action is no device, nothing is read for it.
   * `at` is the stamp of its link record, so the tile reads the same until the link changes.
   */
  readonly action?:
    | { readonly name: string; readonly needsInput: boolean; readonly at?: number | undefined }
    | undefined
}
export const TileRequestSchema: z.ZodType<TileRequest> = z.object({
  deviceId: z.number().int().nonnegative(),
  ref: TileRefSchema,
  authority: z.number().int().nonnegative(),
  iconOverride: IconKeySchema.optional(),
  notification: TileNotificationSchema.optional(),
  choiceFrom: z.number().int().nonnegative().optional(),
  action: z
    .object({ name: z.string(), needsInput: z.boolean(), at: z.number().optional() })
    .optional(),
})

/** Why a tile action was not turned into a call. */
export const TILE_CALL_REFUSALS = ['stale', 'invalid-value', 'unavailable'] as const
export type TileCallRefusalReason = (typeof TILE_CALL_REFUSALS)[number]
