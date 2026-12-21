/**
 * The data a Devices widget button carries (planning#1399): a command and the control strip of a
 * device row. They travel in the VALUES the hub answers, never in the stored design document — a
 * design names the item path of a command (`button.bind`), not a device. The viewer stamps the
 * `slot` (which hub a command was read from) itself, so no field here carries it.
 */
import { z } from 'zod'
import { TileConfirmSchema } from './tile-vocabulary.js'

export const WidgetCommandRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('device'), deviceId: z.number().int() }),
  z.object({ kind: z.literal('action'), actionId: z.string().min(1) }),
])
export type WidgetCommandRef = z.infer<typeof WidgetCommandRefSchema>

export const WidgetOperandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('number'), value: z.number() }),
  z.object({ kind: z.literal('text'), value: z.string() }),
  z.object({ kind: z.literal('step'), value: z.number().int() }),
])
export type WidgetOperand = z.infer<typeof WidgetOperandSchema>

/** The action `device.open` opens a device; an action ref names no device to open. */
export const WIDGET_COMMAND_OPEN_ACTION = 'device.open'

export const WidgetCommandSchema = z
  .object({
    ref: WidgetCommandRefSchema,
    action: z.string().min(1),
    operand: WidgetOperandSchema.optional(),
    guarded: z.boolean().optional(),
    /**
     * Ask before running it (`TILE_CONFIRMS`). A widget cannot show a confirmation: it opens the app
     * on a confirm sheet through `device.open` with this as the `confirm` parameter.
     */
    confirm: TileConfirmSchema.optional(),
  })
  .refine(
    (command) => !(command.ref.kind === 'action' && command.action === WIDGET_COMMAND_OPEN_ACTION),
    {
      message: 'device.open needs a device ref',
      path: ['action'],
    },
  )
export type WidgetCommand = z.infer<typeof WidgetCommandSchema>

export const WidgetControlButtonSchema = z.object({
  id: z.string().min(1),
  icon: z.string().optional(),
  label: z.string().optional(),
  command: WidgetCommandSchema.optional(),
  /** The viewer draws the chip selected (a chips strip names its selection with `selected` too). */
  selected: z.boolean().optional(),
})
export type WidgetControlButton = z.infer<typeof WidgetControlButtonSchema>

export const WidgetControlSchema = z.discriminatedUnion('kind', [
  /**
   * A value the person slides (a level, a speed, a position, a setpoint). `command` carries the
   * action with no operand: the viewer stamps the chosen number. A widget cannot slide, so it turns
   * the slider into step buttons of `step`.
   */
  z.object({
    kind: z.literal('slider'),
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    unit: z.string(),
    command: WidgetCommandSchema,
  }),
  z.object({ kind: z.literal('buttons'), buttons: z.array(WidgetControlButtonSchema) }),
  z.object({
    kind: z.literal('stepper'),
    minus: WidgetControlButtonSchema,
    value: z.string(),
    plus: WidgetControlButtonSchema,
  }),
  z.object({
    kind: z.literal('chips'),
    chips: z.array(WidgetControlButtonSchema),
    selected: z.string().optional(),
  }),
])
export type WidgetControl = z.infer<typeof WidgetControlSchema>
