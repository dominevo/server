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
  /**
   * Where the current selection is read from (a device design carries no state): a `tile.*` field
   * or a `readValues` source key. Absent when the selection has no such read: the renderer draws
   * the button unselected.
   */
  selectedBind: z.string().min(1).max(128).optional(),
  /**
   * Where the button's enabled flag is read from (a boolean `tile.*` field). Absent = always
   * enabled; a bind that reads false or nothing draws the button disabled. A renderer that does not
   * know this field draws it enabled: a press the hub cannot run is refused `stale`, with no effect.
   * On a lone button, `selectedBind` reads a boolean too (selected when true).
   */
  enabledBind: z.string().min(1).max(128).optional(),
})
export type WidgetControlButton = z.infer<typeof WidgetControlButtonSchema>

export const WidgetControlSchema = z.discriminatedUnion('kind', [
  /**
   * A value the person slides (a level, a speed, a position, a setpoint). `command` carries the
   * action with no operand: the viewer stamps the chosen number. A widget cannot slide, so it turns
   * the slider into - / + buttons that move `buttonStep` (absent = `step`): the renderer takes the
   * value it reads, adds or subtracts that, clamps it to `min` / `max` and stamps the result. No
   * value read (no `valueBind`, or the read is null) = the buttons are disabled. It carries no current value (a device design is
   * state-free): `valueBind` names where it is read, `tile.secondary.<type>.value`
   * (`deviceTiles.getTiles`) or a `readValues` source key. Absent when the value has no such read:
   * the renderer draws a placeholder.
   */
  z.object({
    kind: z.literal('slider'),
    valueBind: z.string().min(1).max(128).optional(),
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    /**
     * What one - / + tap moves (planning#1417): a level and a position have `step` 1, too small for
     * a tap, so they carry 10. Absent = the tap moves `step`. The renderer computes the number from
     * the value it reads, clamps it to `min` / `max` and stamps it; no value read = buttons disabled.
     */
    buttonStep: z.number().positive().optional(),
    unit: z.string(),
    command: WidgetCommandSchema,
  }),
  z.object({ kind: z.literal('buttons'), buttons: z.array(WidgetControlButtonSchema) }),
  z.object({
    kind: z.literal('stepper'),
    minus: WidgetControlButtonSchema,
    value: z.string(),
    /** Where the shown value text is read from; absent = `value` as written. A read of nothing draws "—". */
    valueBind: z.string().min(1).max(128).optional(),
    plus: WidgetControlButtonSchema,
  }),
  z.object({
    kind: z.literal('chips'),
    chips: z.array(WidgetControlButtonSchema),
    selected: z.string().optional(),
    /** Where the selected chip id is read from: `tile.secondary.modes.current`, or absent (placeholder). */
    selectedBind: z.string().min(1).max(128).optional(),
  }),
])
export type WidgetControl = z.infer<typeof WidgetControlSchema>
