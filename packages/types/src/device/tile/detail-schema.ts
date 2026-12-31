/**
 * The detail of one device for a small surface (watch, widget): the hero card's facts, badges and
 * rows with their controls, in the caller's language — the whole of what the admin UI card says,
 * not the tile's primary plus two secondaries.
 *
 * It is a PROJECTION of the hero model (`projectDeviceDetail`): it carries no cap, method or
 * arguments. A client names nothing to the hub but a device; what a control does is the hub's to
 * rebuild from the model, as for a tile.
 */
import { z } from 'zod'
import { HeroToneSchema, type HeroTone } from '../hero/hero-state.js'
import { IconKeySchema, type IconKey } from '../icon-catalog.js'
import { WidgetControlSchema, type WidgetControl } from './widget-control.js'
import { DeviceTileSchema, TileTextSchema, type DeviceTile, type TileText } from './tile-schema.js'

export interface DetailFact {
  readonly id: string
  readonly icon: IconKey | null
  readonly text: TileText
  readonly tone: HeroTone
}

export interface DetailBadge {
  readonly id: string
  readonly icon: IconKey
  readonly tone: HeroTone
  /** Percent for a battery, link quality for a link; `null` = not known. */
  readonly value: number | null
  readonly label: TileText
}

export interface DetailPill {
  readonly icon: IconKey | null
  readonly text: TileText
  readonly tone: HeroTone
}

export interface DetailOption {
  readonly value: string
  readonly label: TileText
}

/** What a row lets the person do or read; `null` values are "not reported", never zero. */
export type DetailControl =
  | {
      readonly kind: 'action'
      readonly id: string
      readonly label: TileText
      readonly icon: IconKey
      readonly emphasis: 'primary' | 'normal'
      readonly confirm: string | null
    }
  | {
      readonly kind: 'toggle'
      readonly id: string
      readonly label: TileText
      readonly on: boolean | null
    }
  | {
      readonly kind: 'slider'
      readonly id: string
      readonly label: TileText
      readonly value: number | null
      readonly min: number
      readonly max: number
      readonly step: number
      readonly unit: string
    }
  | {
      readonly kind: 'picker'
      readonly id: string
      readonly label: TileText
      readonly current: string | null
      readonly options: readonly DetailOption[]
    }
  | {
      readonly kind: 'number'
      readonly id: string
      readonly label: TileText
      readonly value: number | null
      readonly step: number | null
      readonly unit: string
    }
  | {
      readonly kind: 'text'
      readonly id: string
      readonly label: TileText
      readonly value: string | null
    }

export interface DetailRow {
  readonly id: string
  readonly icon: IconKey
  /** The row's own name; absent when the kind's name is enough. */
  readonly label: TileText | null
  /** The row's status in words; `null` = nothing to say. */
  readonly status: TileText | null
  readonly pills: readonly DetailPill[]
  readonly controls: readonly DetailControl[]
}

/** One oscillation axis of a fan, with the controls the hub computed for it now (planning#1407). */
export interface DetailOscillationAxis {
  readonly axis: 'horizontal' | 'vertical'
  readonly label: TileText
  readonly icon: IconKey
  readonly oscillating: boolean | null
  readonly sweepFrom: number | null
  readonly sweepTo: number | null
  readonly angle: number | null
  readonly min: number | null
  readonly max: number | null
  readonly step: number | null
  readonly minSpan: number | null
  /** The spans that fit the limits alone. */
  readonly spanOptions: readonly number[]
  /** One button, operand `toggle`; `null` when the device reports no switch for the axis. */
  readonly toggle: WidgetControl | null
  /** The span chips, `selected` set; `null` when none resolve now. */
  readonly spans: WidgetControl | null
  /** `-` / `+` steppers, `value` like `+45°`; a step that moves nothing has no command. */
  readonly from: WidgetControl | null
  readonly to: WidgetControl | null
  readonly fixed: WidgetControl | null
}

export interface DeviceDetail {
  /** The same tile `getTiles` answers: identity, state, primary action. */
  readonly tile: DeviceTile
  readonly facts: readonly DetailFact[]
  readonly badges: readonly DetailBadge[]
  readonly rows: readonly DetailRow[]
  /** A fan's oscillation axes (planning#1407); absent when it has none or the caller may not run them. */
  readonly oscillation?: readonly DetailOscillationAxis[]
  /**
   * The devices of a group (planning#1696), in the group's order, ids only: for a signed-in person
   * or their phone, those they may see that are enabled and not hidden. Present only when there is
   * at least one to name.
   */
  readonly memberIds?: readonly number[] | undefined
}

const text = TileTextSchema
const optionSchema = z.object({ value: z.string(), label: text })
const pillSchema = z.object({ icon: IconKeySchema.nullable(), text, tone: HeroToneSchema })

const controlSchema: z.ZodType<DetailControl> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('action'),
    id: z.string(),
    label: text,
    icon: IconKeySchema,
    emphasis: z.enum(['primary', 'normal']),
    confirm: z.string().nullable(),
  }),
  z.object({ kind: z.literal('toggle'), id: z.string(), label: text, on: z.boolean().nullable() }),
  z.object({
    kind: z.literal('slider'),
    id: z.string(),
    label: text,
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    unit: z.string(),
  }),
  z.object({
    kind: z.literal('picker'),
    id: z.string(),
    label: text,
    current: z.string().nullable(),
    options: z.array(optionSchema),
  }),
  z.object({
    kind: z.literal('number'),
    id: z.string(),
    label: text,
    value: z.number().nullable(),
    step: z.number().nullable(),
    unit: z.string(),
  }),
  z.object({
    kind: z.literal('text'),
    id: z.string(),
    label: text,
    value: z.string().nullable(),
  }),
])

const oscillationAxisSchema: z.ZodType<DetailOscillationAxis> = z.object({
  axis: z.enum(['horizontal', 'vertical']),
  label: text,
  icon: IconKeySchema,
  oscillating: z.boolean().nullable(),
  sweepFrom: z.number().nullable(),
  sweepTo: z.number().nullable(),
  angle: z.number().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  step: z.number().nullable(),
  minSpan: z.number().nullable(),
  spanOptions: z.array(z.number()),
  toggle: WidgetControlSchema.nullable(),
  spans: WidgetControlSchema.nullable(),
  from: WidgetControlSchema.nullable(),
  to: WidgetControlSchema.nullable(),
  fixed: WidgetControlSchema.nullable(),
})

export const DeviceDetailSchema: z.ZodType<DeviceDetail> = z.object({
  tile: DeviceTileSchema,
  facts: z.array(
    z.object({ id: z.string(), icon: IconKeySchema.nullable(), text, tone: HeroToneSchema }),
  ),
  badges: z.array(
    z.object({
      id: z.string(),
      icon: IconKeySchema,
      tone: HeroToneSchema,
      value: z.number().nullable(),
      label: text,
    }),
  ),
  rows: z.array(
    z.object({
      id: z.string(),
      icon: IconKeySchema,
      label: text.nullable(),
      status: text.nullable(),
      pills: z.array(pillSchema),
      controls: z.array(controlSchema),
    }),
  ),
  oscillation: z.array(oscillationAxisSchema).min(1).optional(),
  memberIds: z.array(z.number().int().nonnegative()).min(1).optional(),
})
