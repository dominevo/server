/**
 * What a device's own PAGE shows beyond its card (planning#1422): the parts the rows of the hero have no
 * place for. Every part is optional and says one thing: absent = this hub could not tell, so a client that
 * draws the page keeps its older look instead of dropping a control in silence; `null` inside a part = asked,
 * and the device has none.
 *
 * Declared by interfaces, like `HeroPill`: the inferred copies push the `hero-layout` capability's type past
 * what the compiler can print (TS7056).
 */
import { z } from 'zod'
import { type HeroAction, HeroActionSchema, type HeroCall, HeroCallSchema } from './hero-action.js'
import { type HeroText, HeroTextSchema } from './hero-text.js'

export interface HeroRgb {
  readonly r: number
  readonly g: number
  readonly b: number
}
export const HeroRgbSchema: z.ZodType<HeroRgb> = z.object({
  r: z.number(),
  g: z.number(),
  b: z.number(),
})

/** The colour and the white of a light. */
export interface HeroPageLight {
  /** The colour it shines with, whatever way it reports it; `null` = not reported. */
  readonly current: HeroRgb | null
  /** The colours to offer, each with its call; empty = the light takes no colour. */
  readonly colors: readonly { readonly rgb: HeroRgb; readonly call: HeroCall }[]
  /** The white temperature in kelvin; `null` = the light takes none. */
  readonly white: {
    /** `null` = not reported, or the light shows a colour. */
    readonly kelvin: number | null
    readonly min: number
    readonly max: number
    readonly step: number
    /** Takes the chosen white at `valueArg` in MIRED: `1 000 000 / kelvin`, rounded. */
    readonly call: HeroCall
    readonly valueArg: string
  } | null
}

/** One way to read a number: shown = value * `scale` + `offset`; a difference (a step) takes `scale` alone. */
export interface HeroPageReading {
  /** `null` = it has none. */
  readonly unit: string | null
  readonly scale: number
  readonly offset: number
}
const HeroPageReadingSchema = z.object({
  unit: z.string().nullable(),
  scale: z.number(),
  offset: z.number(),
})

/** What the reading of a settable value (`control`) needs beside its control. */
export interface HeroPageControl {
  /** How a number reads, in each of the two ways a person may choose; `null` = not a number. */
  readonly reads: {
    /** Which of the person's choices picks the way: the temperature scale, or metric / imperial. */
    readonly by: 'temperature' | 'system'
    readonly metric: HeroPageReading
    readonly imperial: HeroPageReading
  } | null
  /** Decimals to print; `null` = as reported. */
  readonly precision: number | null
  /** A date, a time or both; `null` for every other kind. */
  readonly dateTime: {
    readonly shape: 'date' | 'time' | 'datetime'
    /** As the device spells it (ISO); `null` = empty. */
    readonly value: string | null
    readonly call: HeroCall
    readonly valueArg: string
  } | null
}

export interface HeroPageLock {
  /**
   * The contact the operator linked to this lock; `null` = none, or this person may not see that device.
   * A client follows `deviceId` for its changes; `null` there = the linked device cannot be found.
   */
  readonly door: {
    readonly deviceId: number | null
    readonly name: string
    readonly open: boolean | null
  } | null
  /** The lock, or a contact this person sees, says the door is open: it cannot be locked now. */
  readonly doorOpen: boolean
  /** Releases the latch; `null` = the lock cannot, or not in this state. */
  readonly latch: HeroAction | null
}

export interface HeroPageFan {
  /** The presets saved for this fan, each with the call that applies it. */
  readonly saved: readonly { readonly id: string; readonly name: string; readonly call: HeroCall }[]
}

/** A siren sounds for seconds OR a number of plays; choosing neither leaves the siren its own default. */
export interface HeroPageSirenAmount {
  readonly arg: 'durationSeconds' | 'plays'
  readonly values: readonly number[]
}
export interface HeroPageSiren {
  /** `null` = not known, never silent. */
  readonly sounding: boolean | null
  readonly title: HeroText
  /** Epoch ms it falls silent; `null` = silent, or the end is not known. */
  readonly endsAt: number | null
  /** `endsAt` is computed, not reported. */
  readonly estimated: boolean
  readonly sound: HeroAction | null
  readonly stop: HeroAction | null
  readonly amounts: readonly HeroPageSirenAmount[]
}

/** The bounds and the grid a temperature is set on. */
export interface HeroPageClimateScale {
  readonly min: number
  readonly max: number
  readonly step: number
}

/** The dial of a climate device and what its card says beside its rows (D1275). */
export interface HeroPageClimate {
  /** What it does now, in words; `null` = off, or it does not say. */
  readonly doing: HeroText | null
  readonly current: number | null
  readonly humidity: number | null
  /** The humidity it aims for, 0..100; `null` = it has no such target. */
  readonly targetHumidity: number | null
  /** `ring` = a mode that moves towards no temperature: a thin line, never a stretch. */
  readonly dial: 'stretch' | 'ring'
  /** It moves towards its target (or does not say): the stretch is filled, else an outline. */
  readonly works: boolean
  /** One setpoint; `null` = none, or it holds a band. */
  readonly target:
    | (HeroPageClimateScale & {
        readonly value: number
        readonly call: HeroCall
        readonly valueArg: string
      })
    | null
  /** A low and a high setpoint held at once; both ends are sent together. */
  readonly band:
    | (HeroPageClimateScale & {
        readonly low: number
        readonly high: number
        /** `null` = reported, and the device offers no way to set it. */
        readonly call: HeroCall | null
        readonly lowArg: string
        readonly highArg: string
      })
    | null
  /** A radiator valve and its opening, 0..100, `null` until it reports; `null` = there is none. */
  readonly valve: { readonly position: number | null } | null
  /** Turning on starts one of these and the device remembers none: the person is asked. Empty = it need not be. */
  readonly startModes: readonly HeroAction[]
  /** Both commands of a device that has not reported its mode; `null` = its power says it. */
  readonly unread: { readonly turnOn: HeroAction; readonly turnOff: HeroAction } | null
  /** Decimals to print; `null` = as reported. */
  readonly precision: number | null
}

/** A dishwasher, a washer or a dryer: where its cycle is and what it takes now. */
export interface HeroPageAppliance {
  readonly phase: 'idle' | 'run' | 'pause' | 'done' | 'off' | 'error' | 'unknown'
  readonly title: HeroText
  /** Epoch ms the phase began, when the device says. */
  readonly since: number | null
  /** `null` = it declares none. */
  readonly program: {
    readonly options: readonly { readonly id: string; readonly label: string }[]
    readonly selected: string | null
    /** `null` = it takes no other programme now. */
    readonly call: HeroCall | null
    readonly valueArg: string
  } | null
  /** What it takes in this phase, only what its provider implements; all of them while the phase is unknown. */
  readonly commands: readonly HeroAction[]
  /** Why it refuses a start or a resume; `null` = it does not say that it would. */
  readonly startBlocked: HeroText | null
  readonly startsIn: HeroText | null
  /** 0..100 of the cycle. */
  readonly progress: number | null
  /** The machine's own power, apart from a plug that feeds it. */
  readonly power: {
    readonly on: boolean | null
    readonly turnOn: HeroAction
    readonly turnOff: HeroAction
  } | null
}

/** A media player: what plays and where it is, and every command it has. */
export interface HeroPageMedia {
  readonly phase: 'unknown' | 'off' | 'on'
  readonly title: HeroText
  /** Epoch ms it went off, when it is. */
  readonly since: number | null
  readonly track: string | null
  readonly artist: string | null
  /** Where the track is, in ms; `null` = it cannot be moved, or the player has not said. */
  readonly seek: {
    readonly position: number
    readonly duration: number
    /** When `position` was true of a track that plays; `null` = it does not move. */
    readonly playingSince: number | null
    readonly call: HeroCall
    readonly valueArg: string
  } | null
  /** In the order they are drawn. A player that is off takes none of them, nor its volume or sources: they are drawn. */
  readonly transport: readonly HeroAction[]
  readonly volume: {
    /** 0..100; `null` = not reported. */
    readonly level: number | null
    readonly set: {
      readonly min: number
      readonly max: number
      readonly step: number
      readonly call: HeroCall
      readonly valueArg: string
    } | null
    readonly down: HeroAction | null
    readonly up: HeroAction | null
    readonly mute: {
      /** `false` = it never says whether it is muted: a key that sends, no state. */
      readonly reads: boolean
      readonly on: boolean | null
      readonly turnOn: HeroAction
      readonly turnOff: HeroAction
    } | null
  } | null
  readonly source: {
    readonly current: string | null
    readonly options: readonly string[]
    /** `null` = it is only shown. */
    readonly call: HeroCall | null
    readonly valueArg: string
  } | null
  /** `null` = not declared, or not reported. The rows have the two only while the player is on. */
  readonly shuffle: {
    readonly on: boolean
    readonly turnOn: HeroAction
    readonly turnOff: HeroAction
  } | null
  readonly repeat: {
    readonly current: string
    readonly options: readonly string[]
    readonly call: HeroCall
    readonly valueArg: string
  } | null
}

/** An alarm panel: its modes, Disarmed first, and whether it wants a code. No code is ever in here. */
export interface HeroPageAlarm {
  readonly activity:
    | 'unknown'
    | 'disarmed'
    | 'armed'
    | 'arming'
    | 'disarming'
    | 'pending'
    | 'triggered'
  /** Epoch ms of its last change. */
  readonly since: number | null
  /** Asked for by the client and sent as `code` beside the action's own arguments; `null` = the panel does not say. */
  readonly codeRequired: boolean | null
  /** What its provider implements; `current` = the one it is in, or on its way to. */
  readonly modes: readonly {
    readonly current: boolean
    readonly label: HeroText
    readonly action: HeroAction
  }[]
}

export interface HeroPageParts {
  /** Epoch ms of the last change of the device's own power, or of a control's value. */
  readonly since?: number
  /** The restart of a switch that cuts and gives back its own power. */
  readonly powerCycle?: HeroAction | null
  readonly light?: HeroPageLight
  readonly control?: HeroPageControl
  readonly lock?: HeroPageLock
  readonly fan?: HeroPageFan
  readonly siren?: HeroPageSiren
  readonly climate?: HeroPageClimate
  readonly appliance?: HeroPageAppliance
  readonly media?: HeroPageMedia
  readonly alarm?: HeroPageAlarm
}

const SCALE = { min: z.number(), max: z.number(), step: z.number() }
const HeroPageClimateSchema: z.ZodType<HeroPageClimate> = z.object({
  doing: HeroTextSchema.nullable(),
  current: z.number().nullable(),
  humidity: z.number().nullable(),
  targetHumidity: z.number().nullable(),
  dial: z.enum(['stretch', 'ring']),
  works: z.boolean(),
  target: z
    .object({ ...SCALE, value: z.number(), call: HeroCallSchema, valueArg: z.string() })
    .nullable(),
  band: z
    .object({
      ...SCALE,
      low: z.number(),
      high: z.number(),
      call: HeroCallSchema.nullable(),
      lowArg: z.string(),
      highArg: z.string(),
    })
    .nullable(),
  valve: z.object({ position: z.number().nullable() }).nullable(),
  startModes: z.array(HeroActionSchema),
  unread: z.object({ turnOn: HeroActionSchema, turnOff: HeroActionSchema }).nullable(),
  precision: z.number().nullable(),
})

const HeroPageApplianceSchema: z.ZodType<HeroPageAppliance> = z.object({
  phase: z.enum(['idle', 'run', 'pause', 'done', 'off', 'error', 'unknown']),
  title: HeroTextSchema,
  since: z.number().nullable(),
  program: z
    .object({
      options: z.array(z.object({ id: z.string(), label: z.string() })),
      selected: z.string().nullable(),
      call: HeroCallSchema.nullable(),
      valueArg: z.string(),
    })
    .nullable(),
  commands: z.array(HeroActionSchema),
  startBlocked: HeroTextSchema.nullable(),
  startsIn: HeroTextSchema.nullable(),
  progress: z.number().nullable(),
  power: z
    .object({ on: z.boolean().nullable(), turnOn: HeroActionSchema, turnOff: HeroActionSchema })
    .nullable(),
})

const HeroPageMediaSchema: z.ZodType<HeroPageMedia> = z.object({
  phase: z.enum(['unknown', 'off', 'on']),
  title: HeroTextSchema,
  since: z.number().nullable(),
  track: z.string().nullable(),
  artist: z.string().nullable(),
  seek: z
    .object({
      position: z.number(),
      duration: z.number(),
      playingSince: z.number().nullable(),
      call: HeroCallSchema,
      valueArg: z.string(),
    })
    .nullable(),
  transport: z.array(HeroActionSchema),
  volume: z
    .object({
      level: z.number().nullable(),
      set: z.object({ ...SCALE, call: HeroCallSchema, valueArg: z.string() }).nullable(),
      down: HeroActionSchema.nullable(),
      up: HeroActionSchema.nullable(),
      mute: z
        .object({
          reads: z.boolean(),
          on: z.boolean().nullable(),
          turnOn: HeroActionSchema,
          turnOff: HeroActionSchema,
        })
        .nullable(),
    })
    .nullable(),
  source: z
    .object({
      current: z.string().nullable(),
      options: z.array(z.string()),
      call: HeroCallSchema.nullable(),
      valueArg: z.string(),
    })
    .nullable(),
  shuffle: z
    .object({ on: z.boolean(), turnOn: HeroActionSchema, turnOff: HeroActionSchema })
    .nullable(),
  repeat: z
    .object({
      current: z.string(),
      options: z.array(z.string()),
      call: HeroCallSchema,
      valueArg: z.string(),
    })
    .nullable(),
})

const HeroPageAlarmSchema: z.ZodType<HeroPageAlarm> = z.object({
  activity: z.enum(['unknown', 'disarmed', 'armed', 'arming', 'disarming', 'pending', 'triggered']),
  since: z.number().nullable(),
  codeRequired: z.boolean().nullable(),
  modes: z.array(
    z.object({ current: z.boolean(), label: HeroTextSchema, action: HeroActionSchema }),
  ),
})

export const HeroPagePartsSchema: z.ZodType<HeroPageParts> = z.object({
  since: z.number().optional(),
  powerCycle: HeroActionSchema.nullable().optional(),
  light: z
    .object({
      current: HeroRgbSchema.nullable(),
      colors: z.array(z.object({ rgb: HeroRgbSchema, call: HeroCallSchema })),
      white: z
        .object({
          kelvin: z.number().nullable(),
          min: z.number(),
          max: z.number(),
          step: z.number(),
          call: HeroCallSchema,
          valueArg: z.string(),
        })
        .nullable(),
    })
    .optional(),
  control: z
    .object({
      reads: z
        .object({
          by: z.enum(['temperature', 'system']),
          metric: HeroPageReadingSchema,
          imperial: HeroPageReadingSchema,
        })
        .nullable(),
      precision: z.number().nullable(),
      dateTime: z
        .object({
          shape: z.enum(['date', 'time', 'datetime']),
          value: z.string().nullable(),
          call: HeroCallSchema,
          valueArg: z.string(),
        })
        .nullable(),
    })
    .optional(),
  lock: z
    .object({
      door: z
        .object({
          deviceId: z.number().nullable(),
          name: z.string(),
          open: z.boolean().nullable(),
        })
        .nullable(),
      doorOpen: z.boolean(),
      latch: HeroActionSchema.nullable(),
    })
    .optional(),
  fan: z
    .object({
      saved: z.array(z.object({ id: z.string(), name: z.string(), call: HeroCallSchema })),
    })
    .optional(),
  siren: z
    .object({
      sounding: z.boolean().nullable(),
      title: HeroTextSchema,
      endsAt: z.number().nullable(),
      estimated: z.boolean(),
      sound: HeroActionSchema.nullable(),
      stop: HeroActionSchema.nullable(),
      amounts: z.array(
        z.object({ arg: z.enum(['durationSeconds', 'plays']), values: z.array(z.number()) }),
      ),
    })
    .optional(),
  climate: HeroPageClimateSchema.optional(),
  appliance: HeroPageApplianceSchema.optional(),
  media: HeroPageMediaSchema.optional(),
  alarm: HeroPageAlarmSchema.optional(),
})
