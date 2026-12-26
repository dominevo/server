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
import { type HeroTone, HeroToneSchema } from '../hero/hero-state.js'
import { type IconKey, IconKeySchema } from '../icon-catalog.js'
import { type TileChoice, TileChoiceSchema } from './tile-choice-shape.js'
import {
  type TileAccent,
  TileAccentSchema,
  type TileActionId,
  TileActionIdSchema,
  type TileAnimation,
  TileAnimationSchema,
  type TileConfirm,
  TileConfirmSchema,
  type TileGlyphKey,
  TileGlyphKeySchema,
  type TileKind,
  TileKindSchema,
  type TileShape,
  TileShapeSchema,
  type TileValueActionId,
  TileValueActionIdSchema,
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
  /** The action that undoes this one (turnOn / turnOff, lock / unlock, open / close); absent = none. */
  readonly opposite?: TileActionId
}
export type TileAction = TileActionOf<TileText>
export type TileActionDraft = TileActionOf<Phrase>
export const TileActionSchema: z.ZodType<TileAction> = z.object({
  id: TileActionIdSchema,
  label: TileTextSchema,
  confirm: TileConfirmSchema.nullable(),
  needsInput: z.boolean(),
  local: z.boolean(),
  opposite: TileActionIdSchema.optional(),
})

export interface TileModeOptionOf<T> {
  readonly value: string
  readonly label: T
}

/** The unit of a level or speed: a percentage of the device's range. */
export const TILE_SECONDARY_UNIT = '%'
export type TileSecondaryUnit = typeof TILE_SECONDARY_UNIT

/** A second control of a tile. `null` value = the device has not reported it. */
export type TileSecondaryOf<T> =
  | {
      readonly type: 'level'
      readonly value: number | null
      readonly step: number
      /** What `value` counts in (planning#1414). */
      readonly unit?: TileSecondaryUnit
    }
  | {
      readonly type: 'speed'
      readonly value: number | null
      readonly steps: number | null
      readonly unit?: TileSecondaryUnit
    }
  | {
      readonly type: 'position'
      readonly value: number | null
      readonly canStop: boolean
      /** The `value` of a fully open device (planning#1414): a position is 0..100 and says which end is open. */
      readonly openValue?: number
      /** The `value` of a fully closed device. */
      readonly closedValue?: number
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
    unit: z.literal(TILE_SECONDARY_UNIT).optional(),
  }),
  z.object({
    type: z.literal('speed'),
    value: percent,
    steps: z.number().int().nullable(),
    unit: z.literal(TILE_SECONDARY_UNIT).optional(),
  }),
  z.object({
    type: z.literal('position'),
    value: percent,
    canStop: z.boolean(),
    openValue: z.number().optional(),
    closedValue: z.number().optional(),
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

/**
 * What a part of a row unit runs (planning#1422): a tile action through `deviceTiles.run` (with the
 * value for a value action), or a control of the device's detail through `deviceTiles.runControl`
 * (a toggle takes `operand` as its value). Nothing here is a cap call: the hub resolves it from the
 * model as it is NOW, like every other tile command.
 */
export type TileRowCommand =
  | { readonly via: 'run'; readonly action: TileActionId | TileValueActionId }
  | { readonly via: 'control'; readonly control: string; readonly operand?: 'on' | 'off' }
export const TileRowCommandSchema: z.ZodType<TileRowCommand> = z.discriminatedUnion('via', [
  z.object({
    via: z.literal('run'),
    action: z.union([TileActionIdSchema, TileValueActionIdSchema]),
  }),
  z.object({
    via: z.literal('control'),
    control: z.string().min(1),
    operand: z.enum(['on', 'off']).optional(),
  }),
])

/** One button of a row unit: what it runs, in two words and one icon, with the confirmation it asks. */
export interface TileRowActionOf<T> {
  readonly command: TileRowCommand
  readonly label: T
  readonly icon: IconKey
  readonly confirm: TileConfirm | null
  /** The device wants a code, or asks a question no {@link TileConfirm} names: the client opens the device instead. */
  readonly needsInput: boolean
}
export type TileRowAction = TileRowActionOf<TileText>
const TileRowActionSchema: z.ZodType<TileRowAction> = z.object({
  command: TileRowCommandSchema,
  label: TileTextSchema,
  icon: IconKeySchema,
  confirm: TileConfirmSchema.nullable(),
  needsInput: z.boolean(),
})

/** The label and icon of a stepper's - or + button. */
export interface TileRowGlyphOf<T> {
  readonly label: T
  readonly icon: IconKey
}

/**
 * One part of a row unit. `action` is a button; `toggle` is a button pair with the state it flips
 * (`on` null = not reported: draw neither selected); `stepper` is - value + moving a number by `step`
 * inside `min`..`max` (the renderer stamps the number on `command`); `choice` is a list of options
 * with the current one (`current` null = none).
 */
export type TileRowPartOf<T> =
  | ({ readonly type: 'action' } & TileRowActionOf<T>)
  | {
      readonly type: 'toggle'
      readonly on: boolean | null
      readonly turnOn: TileRowActionOf<T>
      readonly turnOff: TileRowActionOf<T>
    }
  | {
      readonly type: 'stepper'
      readonly command: TileRowCommand
      readonly value: number | null
      readonly min: number
      readonly max: number
      readonly step: number
      readonly unit: string | null
      readonly minus: TileRowGlyphOf<T>
      readonly plus: TileRowGlyphOf<T>
    }
  | {
      readonly type: 'choice'
      readonly command: TileRowCommand
      readonly label: T
      readonly icon: IconKey
      readonly current: string | null
      readonly options: readonly TileModeOptionOf<T>[]
    }
export type TileRowPart = TileRowPartOf<TileText>
export type TileRowPartDraft = TileRowPartOf<Phrase>

const TileRowGlyphSchema = z.object({ label: TileTextSchema, icon: IconKeySchema })
export const TileRowPartSchema: z.ZodType<TileRowPart> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('action'),
    command: TileRowCommandSchema,
    label: TileTextSchema,
    icon: IconKeySchema,
    confirm: TileConfirmSchema.nullable(),
    needsInput: z.boolean(),
  }),
  z.object({
    type: z.literal('toggle'),
    on: z.boolean().nullable(),
    turnOn: TileRowActionSchema,
    turnOff: TileRowActionSchema,
  }),
  z.object({
    type: z.literal('stepper'),
    command: TileRowCommandSchema,
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    unit: z.string().nullable(),
    minus: TileRowGlyphSchema,
    plus: TileRowGlyphSchema,
  }),
  z.object({
    type: z.literal('choice'),
    command: TileRowCommandSchema,
    label: TileTextSchema,
    icon: IconKeySchema,
    current: z.string().nullable(),
    options: z.array(z.object({ value: z.string(), label: TileTextSchema })).min(1),
  }),
])

/**
 * One unit of a device's row (planning#1422): parts that stay together (minus, value, plus; start and
 * dock; previous and next). Units come in PRIORITY order: a renderer short of width drops from the
 * end, whole units at a time, and never a unit that is `keep`. `id` is the choice key of the control
 * the unit is (`turnOn`, `setLevel`, ...), so a stored tile choice finds its unit.
 */
export interface TileRowUnitOf<T> {
  readonly id: string
  /** Never dropped, whatever the width. */
  readonly keep?: true
  readonly parts: readonly TileRowPartOf<T>[]
}
export type TileRowUnit = TileRowUnitOf<TileText>
export type TileRowUnitDraft = TileRowUnitOf<Phrase>
export const TileRowUnitSchema: z.ZodType<TileRowUnit> = z.object({
  id: z.string().min(1),
  keep: z.literal(true).optional(),
  parts: z.array(TileRowPartSchema).min(1),
})

/**
 * How a design is FILLED (planning#1422, option C), declared once per design because a design is
 * state-free: the state's colour comes from the tile. A renderer that knows this draws, when
 * `tile.lit` is true, the icon tile and the primary button SOLID in `tile.tone`, on a cell that stays
 * neutral (a muted tone is neutral too); `tile.rowActions` are the secondary actions of the row. A
 * renderer that does not know it draws the design as before.
 */
export const DeviceDesignLookSchema = z.object({
  litBind: z.literal('tile.lit'),
  toneBind: z.literal('tile.tone'),
  accentBind: z.literal('tile.accent'),
  rowActionsBind: z.literal('tile.rowActions'),
  iconFill: z.literal('tone'),
  primaryFill: z.literal('tone'),
  cell: z.literal('neutral'),
})
export type DeviceDesignLook = z.infer<typeof DeviceDesignLookSchema>
export const DEVICE_DESIGN_LOOK: DeviceDesignLook = {
  litBind: 'tile.lit',
  toneBind: 'tile.tone',
  accentBind: 'tile.accent',
  rowActionsBind: 'tile.rowActions',
  iconFill: 'tone',
  primaryFill: 'tone',
  cell: 'neutral',
}

/** What one oscillation axis of a fan is doing, as words and flags a design reads (planning#1407). */
export const TileOscillationAxisSchema = z.object({
  /** The axis switch: `null` = the device reports none. */
  on: z.boolean().nullable(),
  /** The axis sweeps now (or may): the span, From and To groups apply. */
  sweeping: z.boolean(),
  /** The axis holds an angle (or may): the angle group applies. */
  fixed: z.boolean(),
  /** The selected span chip id (degrees, as text); `null` = none selected. */
  span: z.string().nullable(),
  /** `+45°`, `-45°`, `0°`; `null` = not known. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  angle: z.string().nullable(),
  /** Whether a step in that direction moves anything. */
  can: z.object({
    fromMinus: z.boolean(),
    fromPlus: z.boolean(),
    toMinus: z.boolean(),
    toPlus: z.boolean(),
    angleMinus: z.boolean(),
    anglePlus: z.boolean(),
  }),
})
export type TileOscillationAxis = z.infer<typeof TileOscillationAxisSchema>

/**
 * A STATE MIRROR of a fan's oscillation, read by a design's binds (`tile.oscillation.<axis>.on`).
 * It carries no command: the run goes through the control ids. A renderer that does not know this
 * field reads nothing and draws unselected / "—".
 */
export const TileOscillationSchema = z.object({
  /** The summary flag: any axis oscillates; for a single-flag fan, that flag. */
  on: z.boolean().nullable(),
  horizontal: TileOscillationAxisSchema.optional(),
  vertical: TileOscillationAxisSchema.optional(),
})
export type TileOscillation = z.infer<typeof TileOscillationSchema>

/**
 * The temperatures of a tile that heats or cools (planning#1524), as numbers a small renderer
 * draws itself ("20.9° → 19°"). `current`, `target` and both ends of `targetRange` are numbers
 * IN `unit`: a renderer writes them with it and never converts. `unit` is always '°C' today,
 * because the hub holds Celsius; one place (`tileThermalOf`) names the unit and would convert the
 * numbers with it. Each number is `null` when the hub does not know it: never a 0, and never the
 * target in place of what is measured. `target` is the single setpoint, known also while the
 * device is off and for a device with no stepper (`secondary` then has no `setpoint`).
 * `target` and `targetRange` are mutually exclusive: `targetRange` is the dual setpoint of a
 * range mode, in which `target` is `null`; in every other mode `targetRange` is `null`. One
 * decimal.
 */
export const TileThermalSchema = z.object({
  current: z.number().nullable(),
  target: z.number().nullable(),
  targetRange: z.object({ low: z.number(), high: z.number() }).nullable(),
  unit: z.enum(['°C', '°F']),
})
export type TileThermal = z.infer<typeof TileThermalSchema>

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
  /**
   * The colour role of the kind (planning#1414): `tone` follows the state, this does not (a lock is
   * `secured` or `exposed`, any other kind keeps its own). Always emitted; optional on the wire so
   * an older client ignores it.
   */
  readonly accent?: TileAccent
  /**
   * Drawn lit (planning#1422): a solid icon tile and a solid primary button in `tone`, on a neutral
   * cell. Always emitted; `false` for a muted state, a reading, a scene.
   */
  readonly lit?: boolean
  /** The primary is a plain on / off toggle (turnOn / turnOff): a client may draw it as a switch. Absent otherwise. */
  readonly primaryToggle?: true
  /**
   * An UNKNOWN state offers both directions, none selected (planning#1465), only the ones the device
   * supports and the caller may run, at least two. `primary` is `null` meanwhile, so a client that
   * does not know this field draws today's unknown tile. Each action runs through `run` like a primary.
   */
  readonly pair?: readonly TileActionOf<T>[]
  /**
   * The secondary actions of a ROW, in priority order (planning#1422). Absent for a device with
   * none (a sensor) or an offline one.
   */
  readonly rowActions?: readonly TileRowUnitOf<T>[]
  /** A fan's oscillation state (planning#1407); absent for any other device. A mirror, no commands. */
  readonly oscillation?: TileOscillation
  readonly secondary: readonly TileSecondaryOf<T>[]
  /**
   * A thermostat's or a water heater's temperatures as numbers in `thermal.unit`; absent for any
   * other device (a heat pump and a vehicle included), and for one that is offline or has not
   * answered. `value` is the measured one, as text in the same unit.
   */
  readonly thermal?: TileThermal
  /** Lock, gate, garage or door cover, alarm: a tile a phone-held credential may not drive while the phone is locked. */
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
  accent: TileAccentSchema.optional(),
  lit: z.boolean().optional(),
  primaryToggle: z.literal(true).optional(),
  pair: z.array(TileActionSchema).min(2).optional(),
  rowActions: z.array(TileRowUnitSchema).optional(),
  oscillation: TileOscillationSchema.optional(),
  secondary: z.array(TileSecondarySchema).max(2),
  thermal: TileThermalSchema.optional(),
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
   * The caller's OWN choice (planning#1543): it wins, field by field, over every stored one,
   * whichever device that comes from. Absent = the stored choice alone.
   */
  readonly ownChoice?: TileChoice | undefined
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
  ownChoice: TileChoiceSchema.optional(),
  action: z
    .object({ name: z.string(), needsInput: z.boolean(), at: z.number().optional() })
    .optional(),
})

/** Why a tile action was not turned into a call. */
export const TILE_CALL_REFUSALS = ['stale', 'invalid-value', 'unavailable'] as const
export type TileCallRefusalReason = (typeof TILE_CALL_REFUSALS)[number]
