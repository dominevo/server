/** What a tile offers to press, and how much of it fits. Pure: nothing here knows a device type. */
import {
  type DeviceTile,
  LEVEL_ACTION_ICONS,
  type TileAction,
  type TileRowAction,
  type TileRowPart,
  type TileRowUnit,
} from '@dominevo/types'

/** Sizes in px, as the controls are drawn. */
export const CONTROL_GAP_PX = 6
const BUTTON_PX = 34
const STEPPER_PX = 98
const LABEL_PX = 28
const LETTER_PX = 7.5
/** The icon and the two lines above the controls, with the padding of the tile. */
const TEXT_ROWS_PX = 60
const CONTROL_ROW_PX = 38

const rowAction = (action: TileAction): TileRowAction => ({
  command: { via: 'run', action: action.id },
  label: action.label,
  icon: LEVEL_ACTION_ICONS[action.id],
  confirm: action.confirm,
  needsInput: action.needsInput,
})

const actionsOf = (part: TileRowPart): readonly TileRowAction[] => {
  if (part.type === 'action') return [part]
  return part.type === 'toggle' ? [part.turnOn, part.turnOff] : []
}

export function runsPrimary(action: TileRowAction, tile: DeviceTile): boolean {
  return action.command.via === 'run' && action.command.action === tile.primary?.id
}

function leading(tile: DeviceTile): readonly TileAction[] {
  const actions = tile.pair ?? (tile.primary ? [tile.primary] : [])
  // A local action (a snapshot) runs on a phone, never through the hub.
  return actions.filter((action) => !action.local)
}

/**
 * The units of a tile in priority order. The main action comes first when the units do not hold it
 * already, and so do both directions of a state nobody knows.
 */
export function unitsOf(tile: DeviceTile): readonly TileRowUnit[] {
  const units = tile.rowActions ?? []
  const held = units
    .flatMap((unit) => unit.parts.flatMap(actionsOf))
    .flatMap(({ command }) => (command.via === 'run' ? [command.action] : []))
  const missing = leading(tile).filter((action) => !held.includes(action.id))
  if (missing.length === 0) return units
  const parts = missing.map((action): TileRowPart => ({ type: 'action', ...rowAction(action) }))
  return [{ id: 'primary', keep: true, parts }, ...units]
}

function partWidth(part: TileRowPart, labelled: boolean): number {
  if (part.type === 'stepper') return STEPPER_PX
  if (part.type === 'toggle' && part.on === null) return 2 * BUTTON_PX + CONTROL_GAP_PX
  if (part.type !== 'action' || !labelled) return BUTTON_PX
  return BUTTON_PX + LABEL_PX + part.label.text.length * LETTER_PX
}

function unitWidth(unit: TileRowUnit, labelled: boolean): number {
  const parts = unit.parts.reduce((sum, part) => sum + partWidth(part, labelled), 0)
  return parts + (unit.parts.length - 1) * CONTROL_GAP_PX
}

/** How many rows of controls a tile of this height has room for. */
export const controlRows = (height: number): number =>
  Math.max(1, Math.floor((height - TEXT_ROWS_PX + CONTROL_GAP_PX) / CONTROL_ROW_PX))

export interface ShownControls {
  readonly units: readonly TileRowUnit[]
  /** The buttons carry their words. */
  readonly labelled: boolean
}

/** A unit without its stepper: the volume goes, its mute button stays. A stepper alone stays too. */
function withoutStepper(unit: TileRowUnit): TileRowUnit {
  const buttons = unit.parts.filter(({ type }) => type !== 'stepper')
  return buttons.length === 0 ? unit : { ...unit, parts: buttons }
}

/** Drops whole units from the end, in priority order, never a `keep` one. */
function leadingThatFit(
  units: readonly TileRowUnit[],
  width: number,
  rows: number,
): readonly TileRowUnit[] {
  let row = 1
  let used = 0
  let full = false
  return units.filter((unit) => {
    const wanted = unitWidth(unit, false)
    const next = used === 0 ? wanted : used + CONTROL_GAP_PX + wanted
    if (!full && next <= width) {
      used = next
      return true
    }
    if (!full && row < rows && wanted <= width) {
      row += 1
      used = wanted
      return true
    }
    full = true
    return unit.keep === true
  })
}

/**
 * Steppers give way when more units fit without them. The larger of two counts that only grow with
 * the width: a wider tile never offers fewer units than a narrower one.
 */
function fitting(
  units: readonly TileRowUnit[],
  width: number,
  rows: number,
): readonly TileRowUnit[] {
  const whole = leadingThatFit(units, width, rows)
  const compact = leadingThatFit(units.map(withoutStepper), width, rows)
  return compact.length > whole.length ? compact : whole
}

/** A guarded tile (a lock, an alarm) spells its actions out when they all fit. */
export function shownControls(tile: DeviceTile, width: number, height: number): ShownControls {
  const units = unitsOf(tile)
  // The remote has its own button, always shown.
  const room = tile.remote === true ? width - BUTTON_PX - CONTROL_GAP_PX : width
  const spelled =
    units.reduce((sum, unit) => sum + unitWidth(unit, true), 0) +
    (units.length - 1) * CONTROL_GAP_PX
  if (tile.guarded && spelled <= room) return { units, labelled: true }
  return { units: fitting(units, room, controlRows(height)), labelled: false }
}
