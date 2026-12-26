/**
 * The hero MODEL (D1023): what a device's hero says, as pure data. One base
 * shape for every device, filled by the capabilities the device is bound to;
 * a type chooses its look and which ROWS it carries, never the base slots.
 *
 * The base slots are reserved — filled when the device has the cap, empty
 * space otherwise:
 *   - `remote`        the button (the remote itself is a separate sheet);
 *   - `consumables`   an icon that opens a tooltip;
 *   - `consumption`   ONE value (power in W, else the running state) whose
 *                     tooltip carries the detail;
 *   - `ownPower`      the device's OWN power (`switch`, or the media player's
 *                     turn on / off), with `timedRun` beside it when offered;
 *   - `powerSupply`   the plug that feeds the device (`power-source`).
 * `ownPower` and `powerSupply` are never merged and no layout can hide
 * either (Addendum 6): they are not part of {@link HeroLayout}.
 *
 * Zod-first, so the `hero-layout` cap serves it without a second declaration of
 * the shape; both clients render this and nothing else. No React, no I/O.
 */
import { DeviceErrorSeveritySchema } from '../../capabilities/error.cap.js'
import { z } from 'zod'
import { FanOscillationAxisNameSchema } from '../../capabilities/fan-control.cap.js'
import { TimedRunQuickRunSchema } from '../../capabilities/timed-run.cap.js'
import { IconKeySchema, type IconKey } from '../icon-catalog.js'
import {
  HERO_ANIMATIONS,
  HERO_BACKGROUNDS,
  HeroStateSchema,
  HeroToneSchema,
  StateLookSchema,
  type HeroTone,
} from './hero-state.js'
import { HeroMeasurementSchema, HeroMeasurementsSchema } from './hero-measurement.js'
import { HeroSceneSchema } from './hero-scene.js'
import { HeroTextSchema, type HeroText } from './hero-text.js'
import { heroPhrase, type HeroPhrase } from './hero-draft.js'
import { TileHeatActivitySchema, TileKindSchema } from '../tile/tile-vocabulary.js'

/** The rows a layout may carry. Each is built from the caps the device is bound to. */
export const HERO_ROW_IDS = [
  'progress',
  'run-for',
  'cycle',
  'program',
  'appliance-power',
  'now-playing',
  'playback',
  'volume',
  'source',
  'contact',
  'motion-trigger',
  'lock',
  'alarm',
  'fan',
  'vacuum',
  'vacuum-suction',
  'mower',
  'feeder',
  'fountain',
  'pump-cycle',
  'automation',
  'script',
  'do-not-disturb',
  'brightness',
  'color',
  'cover',
  'valve',
  'humidifier',
  'update',
  'button',
  'climate-mode',
  'climate-fan',
  'setpoint',
  'channel',
  'control',
  'circuit',
  'heat-pump-power',
  'system-mode',
  'where',
] as const
export const HeroRowIdSchema = z.enum(HERO_ROW_IDS)
export type HeroRowId = z.infer<typeof HeroRowIdSchema>

/**
 * The label a row carries at its left ("Phase | value | action"), per row id: the
 * vocabulary of layout A, so no client names a row itself.
 */
export const HERO_ROW_LABELS: Readonly<Record<HeroRowId, HeroPhrase>> = {
  progress: heroPhrase('model.heroRowLabels.progress', 'Progress'),
  'run-for': heroPhrase('model.heroRowLabels.runFor', 'Run for'),
  cycle: heroPhrase('model.heroRowLabels.cycle', 'Cycle'),
  program: heroPhrase('model.heroRowLabels.program', 'Program'),
  'appliance-power': heroPhrase('model.heroRowLabels.appliancePower', 'Appliance'),
  'now-playing': heroPhrase('model.heroRowLabels.nowPlaying', 'Now playing'),
  playback: heroPhrase('model.heroRowLabels.playback', 'Playback'),
  volume: heroPhrase('model.heroRowLabels.volume', 'Volume'),
  source: heroPhrase('model.heroRowLabels.source', 'Source'),
  contact: heroPhrase('model.heroRowLabels.contact', 'Door'),
  'motion-trigger': heroPhrase('model.heroRowLabels.motionTrigger', 'Motion'),
  lock: heroPhrase('model.heroRowLabels.lock', 'Lock'),
  alarm: heroPhrase('model.heroRowLabels.alarm', 'Alarm'),
  fan: heroPhrase('model.heroRowLabels.fan', 'Fan'),
  vacuum: heroPhrase('model.heroRowLabels.vacuum', 'Cleaning'),
  'vacuum-suction': heroPhrase('model.heroRowLabels.vacuumSuction', 'Suction'),
  mower: heroPhrase('model.heroRowLabels.mower', 'Mowing'),
  feeder: heroPhrase('model.heroRowLabels.feeder', 'Feed now'),
  fountain: heroPhrase('model.heroRowLabels.fountain', 'Pump'),
  'pump-cycle': heroPhrase('model.heroRowLabels.pumpCycle', 'Pump cycle'),
  automation: heroPhrase('model.heroRowLabels.automation', 'Automation'),
  script: heroPhrase('model.heroRowLabels.script', 'Script'),
  'do-not-disturb': heroPhrase('model.heroRowLabels.doNotDisturb', 'Do not disturb'),
  brightness: heroPhrase('model.heroRowLabels.brightness', 'Brightness'),
  color: heroPhrase('model.heroRowLabels.color', 'Colour'),
  cover: heroPhrase('model.heroRowLabels.cover', 'Position'),
  valve: heroPhrase('model.heroRowLabels.valve', 'Valve'),
  humidifier: heroPhrase('model.heroRowLabels.humidifier', 'Humidifier'),
  update: heroPhrase('model.heroRowLabels.update', 'Firmware'),
  button: heroPhrase('model.heroRowLabels.button', 'Action'),
  'climate-mode': heroPhrase('model.heroRowLabels.climateMode', 'Mode'),
  'climate-fan': heroPhrase('model.heroRowLabels.climateFan', 'Fan'),
  setpoint: heroPhrase('model.heroRowLabels.setpoint', 'Setpoint'),
  channel: heroPhrase('model.heroRowLabels.channel', 'Channel'),
  control: heroPhrase('model.heroRowLabels.control', 'Control'),
  circuit: heroPhrase('model.heroRowLabels.circuit', 'Circuit'),
  'heat-pump-power': heroPhrase('model.heroRowLabels.heatPumpPower', 'Power'),
  'system-mode': heroPhrase('model.heroRowLabels.systemMode', 'Mode'),
  where: heroPhrase('model.heroRowLabels.where', 'Where'),
}

/** Argument values an action carries; the device id is added by the renderer. */
export type HeroScalar = string | number | boolean
/** A scalar, or a nested object of them (a cap input such as `{ color: { mode, hsv: { h, s, v } } }`). */
export type HeroArgValue = HeroScalar | { [key: string]: HeroArgValue }
export const HeroArgValueSchema: z.ZodType<HeroArgValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.record(z.string(), HeroArgValueSchema)]),
)
export const HeroArgsSchema = z.record(z.string(), HeroArgValueSchema)
export type HeroArgs = z.infer<typeof HeroArgsSchema>

function setArgAt(args: HeroArgs, keys: readonly string[], value: HeroScalar): HeroArgs {
  const [head, ...rest] = keys
  if (head === undefined) return args
  if (rest.length === 0) return { ...args, [head]: value }
  const child = args[head]
  const base: HeroArgs = typeof child === 'object' ? child : {}
  return { ...args, [head]: setArgAt(base, rest, value) }
}

/**
 * `args` with the chosen value set at `path` (`level`, or `control.value` for a value
 * that lives inside a nested argument). The original is not touched; a renderer builds
 * the call of a slider or picker with this.
 */
export function heroArgsWithValue(args: HeroArgs, path: string, value: HeroScalar): HeroArgs {
  return setArgAt(args, path.split('.'), value)
}

/** A cap method called on the hero's device. */
export const HeroCallSchema = z.object({
  cap: z.string(),
  method: z.string(),
  args: HeroArgsSchema,
})
export type HeroCall = z.infer<typeof HeroCallSchema>

/** The question a surface asks before it runs a control; the words are the surface's own. */
export const HeroConfirmSchema = z.enum(['off-while-running', 'unlock', 'install', 'press'])
export type HeroConfirm = z.infer<typeof HeroConfirmSchema>

/**
 * Declared by its interface, like {@link HeroPill}: an action sits in every control,
 * and a second inferred copy of it pushes the `hero-layout` capability's type past what
 * the compiler can print (TS7056).
 */
export interface HeroAction {
  /** Unique within the model; the `gated` list and the specs name it. */
  readonly id: string
  readonly label: HeroText
  readonly icon: IconKey
  readonly call: HeroCall
  readonly emphasis: 'primary' | 'normal'
  /** Ask before running it. */
  readonly confirm: HeroConfirm | null
}
export const HeroActionSchema: z.ZodType<HeroAction> = z.object({
  id: z.string(),
  label: HeroTextSchema,
  icon: IconKeySchema,
  call: HeroCallSchema,
  emphasis: z.enum(['primary', 'normal']),
  confirm: HeroConfirmSchema.nullable(),
})

export const HeroControlSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('action'), action: HeroActionSchema }),
  z.object({
    kind: z.literal('toggle'),
    id: z.string(),
    label: HeroTextSchema,
    /** `null` = not known; never drawn as off. */
    on: z.boolean().nullable(),
    turnOn: HeroActionSchema,
    turnOff: HeroActionSchema,
  }),
  z.object({
    kind: z.literal('slider'),
    id: z.string(),
    label: HeroTextSchema,
    /** `null` = the device has not reported a level: drawn as unknown. */
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    unit: z.string(),
    call: HeroCallSchema,
    /** The argument that takes the chosen value. */
    valueArg: z.string(),
    /**
     * The light's own switch reads off: `value` is the level it last had, drawn in the muted
     * tone instead of the active fill. The slider still sets it. Absent = active, and so is a
     * switch that has not reported.
     */
    inactive: z.boolean().optional(),
    /** Moving it asks first, as an action's `confirm` does (a garage's position). Absent = no question. */
    confirm: HeroConfirmSchema.optional(),
  }),
  z.object({
    kind: z.literal('picker'),
    id: z.string(),
    label: HeroTextSchema,
    current: z.string().nullable(),
    options: z.array(z.string()),
    /** A readable label per option value; an option without one is drawn as its raw value. */
    optionLabels: z.record(z.string(), HeroTextSchema).optional(),
    call: HeroCallSchema,
    valueArg: z.string(),
  }),
  /** A number the device takes without known bounds: typed in, never slid. */
  z.object({
    kind: z.literal('number'),
    id: z.string(),
    label: HeroTextSchema,
    value: z.number().nullable(),
    /** `null` = any number; the device rounds what it does not accept. */
    step: z.number().nullable(),
    unit: z.string(),
    call: HeroCallSchema,
    valueArg: z.string(),
  }),
  /** Free text the device takes. */
  z.object({
    kind: z.literal('text'),
    id: z.string(),
    label: HeroTextSchema,
    value: z.string().nullable(),
    call: HeroCallSchema,
    valueArg: z.string(),
  }),
])
export type HeroControl = z.infer<typeof HeroControlSchema>

/** One value drawn as a pill: an icon, the words, a tone. `null` icon = text only. */
export interface HeroPill {
  readonly icon: IconKey | null
  readonly text: HeroText
  readonly tone: HeroTone
}
/** Declared by its interface: a `z.infer` of one more icon union pushes the cap's inferred type past what the compiler can print. */
export const HeroPillSchema: z.ZodType<HeroPill> = z.object({
  icon: IconKeySchema.nullable(),
  text: HeroTextSchema,
  tone: HeroToneSchema,
})

/**
 * Rows whose action and slider controls belong ON the scene (the curtain's buttons, the
 * lock's key, the player's transport) and not in a row under it. The model says it, so
 * every client draws the same placement; a control of another kind stays in a row.
 */
export const HERO_SCENE_ROW_IDS: ReadonlySet<HeroRowId> = new Set([
  'cover',
  'valve',
  'lock',
  'vacuum',
  'playback',
  'brightness',
])

export const HeroRowSchema = z.object({
  id: HeroRowIdSchema,
  /** `scene`: the row's action and slider controls are drawn on the scene. Absent: an ordinary row. */
  placement: z.enum(['row', 'scene']).optional(),
  /** The row's own name when the kind's label would not tell rows of one kind apart (a circuit's label). */
  label: HeroTextSchema.optional(),
  /** A group header drawn above the row when it differs from the previous row's ("System"). */
  group: HeroTextSchema.optional(),
  /** Values drawn as pills across the row (a heat pump's powers). */
  pills: z.array(HeroPillSchema).optional(),
  icon: IconKeySchema,
  /** The row's status, in words. `null` = nothing to say. */
  status: HeroTextSchema.nullable(),
  controls: z.array(HeroControlSchema),
  /** A bar under the row's label, 0..1; `null` / absent = no bar. */
  progress: z.number().min(0).max(1).nullable().optional(),
})
export type HeroRow = z.infer<typeof HeroRowSchema>

export const HeroDetailSchema = z.object({
  label: HeroTextSchema,
  value: z.union([z.number(), z.string()]),
  unit: z.string().nullable(),
})
export type HeroDetail = z.infer<typeof HeroDetailSchema>

export const HeroBadgeSchema = z.object({
  id: z.enum(['battery', 'network-link', 'integration']),
  icon: IconKeySchema,
  tone: HeroToneSchema,
  /** Percent for a battery, link quality for a link; `null` = not known. */
  value: z.number().nullable(),
  label: HeroTextSchema,
})
export type HeroBadge = z.infer<typeof HeroBadgeSchema>

/** The id of the action a row recognises as "open the device's remote". */
export const REMOTE_OPEN_ACTION_ID = 'remote.open'

export const HeroRemoteSlotSchema = z.object({
  /** Saved commands; `null` = not known yet (the button still shows). */
  commands: z.number().int().nullable(),
  /**
   * The control a list row draws as the "open the remote" icon. Recognised by its id
   * ({@link REMOTE_OPEN_ACTION_ID}); it changes no state, so a client opens the remote
   * instead of running `call`. Absent on a model from an older server.
   */
  open: HeroActionSchema.optional(),
})
export type HeroRemoteSlot = z.infer<typeof HeroRemoteSlotSchema>

export const HeroConsumableItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  level: z.number().nullable(),
  needsAttention: z.boolean(),
})
export type HeroConsumableItem = z.infer<typeof HeroConsumableItemSchema>

export const HeroConsumablesSlotSchema = z.object({
  items: z.array(HeroConsumableItemSchema),
  attention: z.number().int(),
})
export type HeroConsumablesSlot = z.infer<typeof HeroConsumablesSlotSchema>

export const HeroConsumptionSlotSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('power'),
    watts: z.number(),
    detail: z.array(HeroDetailSchema),
  }),
  z.object({
    kind: z.literal('running'),
    /** `null` = the device has not answered. */
    running: z.boolean().nullable(),
    since: z.number().nullable(),
    phase: z.string().nullable(),
    detail: z.array(HeroDetailSchema),
  }),
])
export type HeroConsumptionSlot = z.infer<typeof HeroConsumptionSlotSchema>

export const HeroOwnPowerSlotSchema = z.object({
  /** Which cap the power is switched through; the renderer never needs it. */
  source: z.enum(['switch', 'media-player', 'climate-control']),
  /** `null` = unknown, never off. */
  on: z.boolean().nullable(),
  assumed: z.boolean(),
  turnOn: HeroActionSchema,
  turnOff: HeroActionSchema,
})
export type HeroOwnPowerSlot = z.infer<typeof HeroOwnPowerSlotSchema>

export const HeroTimedRunSlotSchema = z.object({
  activeUntil: z.number().nullable(),
  quickRun: TimedRunQuickRunSchema,
  run: HeroActionSchema,
  cancel: HeroActionSchema,
  /**
   * Whole units left (the limit's unit, ceil). `null` while nothing is armed.
   * A number, not words: the row formats it, and a text here would not fit the
   * hero-layout declaration.
   */
  remaining: z.number().nullable(),
})
export type HeroTimedRunSlot = z.infer<typeof HeroTimedRunSlotSchema>

export const HeroPowerSupplySlotSchema = z.object({
  /** The plug's state; `null` = unknown, never off. */
  on: z.boolean().nullable(),
  /** Off asks for a confirmation while the device runs. */
  confirmOffWhileRunning: z.boolean(),
  running: z.boolean().nullable(),
  /**
   * `null` when the linked switch ANSWERED it only reports (a PoE port seen through an
   * API key): power on / off would always be refused. The restart stays (D1058).
   */
  powerOn: HeroActionSchema.nullable(),
  powerOff: HeroActionSchema.nullable(),
  restart: HeroActionSchema,
})
export type HeroPowerSupplySlot = z.infer<typeof HeroPowerSupplySlotSchema>

const HeroStateBackdropSchema = z.object({
  token: z.enum(HERO_BACKGROUNDS),
  animation: z.enum(HERO_ANIMATIONS),
})

/**
 * One fact the layout prints: on the hero's top line, in a row's status line
 * (joined by " · ") or as a row's trailing fact. `id` names the kind so a client
 * can pick one without parsing the words.
 */
export const HERO_FACT_IDS = [
  'power',
  'energy',
  'battery',
  'link',
  'phase',
  'remaining',
  'volume',
  'source',
  'consumables',
  'since',
  'speed',
  'progress',
  'level',
  'last-run',
  'event',
  'members',
  'failures',
  'reading',
  'climate',
  'temperature',
  'humidity',
  'pressure',
  'air-quality',
  'illuminance',
  'valve',
] as const
export const HeroFactSchema = z.object({
  id: z.enum(HERO_FACT_IDS),
  icon: IconKeySchema.nullable(),
  text: HeroTextSchema,
  tone: HeroToneSchema,
})
export type HeroFact = z.infer<typeof HeroFactSchema>

/** A labelled value beside the scene. */
export const HeroSideTileSchema = z.object({
  label: HeroTextSchema,
  value: HeroTextSchema,
  tone: HeroToneSchema.optional(),
  /**
   * Epoch ms when the tile reads a clock time (an appliance's end): a client prints it in
   * the viewer's own time zone; `value` is the fallback for one that cannot.
   */
  at: z.number().optional(),
})
export type HeroSideTile = z.infer<typeof HeroSideTileSchema>

/** At most two tiles per side of the scene. */
export const HERO_SIDE_TILES_MAX = 2
export const HeroSideTilesSchema = z.object({
  left: z.array(HeroSideTileSchema).max(HERO_SIDE_TILES_MAX),
  right: z.array(HeroSideTileSchema).max(HERO_SIDE_TILES_MAX),
})
export type HeroSideTiles = z.infer<typeof HeroSideTilesSchema>

export const HeroBackgroundSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('artwork'),
    url: z.string(),
    /** Drawn while the artwork loads or fails. */
    fallback: HeroStateBackdropSchema,
  }),
  z.object({ kind: z.literal('state'), ...HeroStateBackdropSchema.shape }),
])
export type HeroBackground = z.infer<typeof HeroBackgroundSchema>

export const HeroProvenanceSchema = z.object({
  partId: z.string(),
  cap: z.string(),
})
export type HeroProvenance = z.infer<typeof HeroProvenanceSchema>

/** One stepper target: the angle now, and where a press down or up goes (`null` = disabled). */
export const HeroAngleStepSchema = z.object({
  value: z.number(),
  minus: z.number().nullable(),
  plus: z.number().nullable(),
})
export type HeroAngleStep = z.infer<typeof HeroAngleStepSchema>

/** One span chip resolved against the sweep the axis has now. */
export const HeroSpanSchema = z.object({
  span: z.number(),
  sweepFrom: z.number(),
  sweepTo: z.number(),
  selected: z.boolean(),
})
export type HeroSpan = z.infer<typeof HeroSpanSchema>

/**
 * One oscillation axis of a fan (planning#1407): the raw readings (`null` = not reported, never
 * `0`) and what the hub offers on top of them. A control names an intent and the hub recomputes
 * the angles when it runs, so none of these numbers is ever sent back by a client.
 */
export const HeroOscillationAxisSchema = z.object({
  axis: FanOscillationAxisNameSchema,
  label: HeroTextSchema,
  icon: IconKeySchema,
  oscillating: z.boolean().nullable(),
  sweepFrom: z.number().nullable(),
  sweepTo: z.number().nullable(),
  angle: z.number().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  step: z.number().nullable(),
  minSpan: z.number().nullable(),
  /** The spans that fit the limits alone; `[]` when the limits are unknown. */
  spanOptions: z.array(z.number()),
  /** The chips resolved now; `[]` unless the axis can sweep and its sweep is known. */
  spans: z.array(HeroSpanSchema),
  from: HeroAngleStepSchema.nullable(),
  to: HeroAngleStepSchema.nullable(),
  fixed: HeroAngleStepSchema.nullable(),
})
export type HeroOscillationAxis = z.infer<typeof HeroOscillationAxisSchema>

/**
 * The temperatures of a device that LEADS with the temperature it measures (a thermostat, a
 * water heater: `leadsWithOwnTemperature`), as NUMBERS in degrees Celsius, the unit the hub
 * holds (planning#1524). `null` = the device did not report it: never a 0, and never one number
 * standing in for the other. `target` and `targetRange` are mutually exclusive: `targetRange` is
 * the dual setpoint of a range mode (`climateTargets`), in which `target` is `null`; in every
 * other mode `targetRange` is `null`.
 */
export const HeroThermalSchema = z.object({
  current: z.number().nullable(),
  target: z.number().nullable(),
  targetRange: z.object({ low: z.number(), high: z.number() }).nullable(),
})
export type HeroThermal = z.infer<typeof HeroThermalSchema>

/** One fault the device reports. */
export const HeroFaultSchema = z.object({
  /** The device's own code; `null` = it gave none. */
  code: z.string().nullable(),
  label: HeroTextSchema,
  severity: DeviceErrorSeveritySchema,
  /** Epoch ms the fault started. Absent = not known: a client then says nothing about when. */
  since: z.number().optional(),
})
export type HeroFault = z.infer<typeof HeroFaultSchema>

export const HeroModelSchema = z.object({
  deviceId: z.number().int(),
  type: z.string(),
  role: z.string().nullable(),
  name: z.string(),
  state: HeroStateSchema,
  /** The state is the driver's own guess (infrared has no feedback). */
  stateAssumed: z.boolean(),
  /**
   * What the device's tile says when the hero's eight states are too coarse to tell it (a lock
   * that is jammed, a cover half open, an alarm arming): the kind and the state the tile is in.
   * Absent = the hero state is enough, or the device has no such reading. When present the
   * hero's tone and animation are the tile's (`TILE_LOOK`): the scene card and a tile agree.
   */
  tileState: z
    .object({
      kind: TileKindSchema,
      state: z.string(),
      /** What a water heater or a heat pump that is on is doing; it decides the tone, never the state word. Absent = nothing says so. */
      activity: TileHeatActivitySchema.optional(),
    })
    .optional(),
  /** What a thermostat or a water heater measures and aims for, as numbers; absent for every other kind (a heat pump and a vehicle included), and for an unanswered or an offline device. */
  thermal: HeroThermalSchema.optional(),
  look: StateLookSchema,
  /**
   * The device's tile is drawn solid in its tone (`DeviceTile.lit`, one verdict: `tileShadeOf`).
   * `false` with a tone other than `muted` is the colour without the fill: a thermostat that waits.
   * For a climate device a client must read it: `state` says `on` in both cases. For the other kinds
   * a client may still tell it from `state`, as the app does. Absent = an older server.
   */
  lit: z.boolean().optional(),
  background: HeroBackgroundSchema,
  /** Which animated picture the hero (and the list row) draws; its motion is `look.animation`. */
  scene: HeroSceneSchema,
  /** The top line's inline facts, in order; never wraps, so a client may cut the tail. */
  facts: z.array(HeroFactSchema),
  sideTiles: HeroSideTilesSchema,
  /** The status line under the main icon. */
  title: HeroTextSchema,
  /** The scene's top line when it says more than `title`; absent = draw the title. */
  caption: HeroTextSchema.optional(),
  badges: z.array(HeroBadgeSchema),
  remote: HeroRemoteSlotSchema.nullable(),
  /** The foot button that opens the device's history: "History", "Cycles", "Meals", "Access". */
  historyLabel: HeroTextSchema,
  consumables: HeroConsumablesSlotSchema.nullable(),
  consumption: HeroConsumptionSlotSchema.nullable(),
  ownPower: HeroOwnPowerSlotSchema.nullable(),
  timedRun: HeroTimedRunSlotSchema.nullable(),
  powerSupply: HeroPowerSupplySlotSchema.nullable(),
  rows: z.array(HeroRowSchema),
  /**
   * The ONE measurement of a simple sensor, drawn once inside the scene in place of
   * the caption, tiles and value chips. Absent = the card draws as before.
   */
  measurement: HeroMeasurementSchema.optional(),
  /**
   * EVERY measurement of a sensor, the role's own reading first (a sensor with one measuring
   * cap has one, and `measurement` too). Two or more draw the pie card; absent = not a sensor.
   */
  measurements: HeroMeasurementsSchema.optional(),
  /**
   * The oscillation axes of a fan that reports any (planning#1407). Absent = no axis, or the
   * device is offline: the fan keeps its single `fan.oscillating` toggle.
   */
  oscillation: z.array(HeroOscillationAxisSchema).min(1).optional(),
  /**
   * The faults the device reports (planning#1422), the principal first. `[]` = it answered that it
   * has none; absent = not known (no `error` capability, or not read yet), never "no fault". On an
   * offline device they are the last ones it reported.
   */
  faults: z.array(HeroFaultSchema).optional(),
  /**
   * Epoch ms since when the device is offline. Present only while `state` is `offline` and the hub
   * recorded the moment; absent = not known, and a client then says "offline" alone.
   */
  offlineSince: z.number().optional(),
  /** Ids of parts that actuate the device, hidden from a session that may not act on it. */
  gated: z.array(z.string()),
  provenance: z.array(HeroProvenanceSchema),
})
export type HeroModel = z.infer<typeof HeroModelSchema>
