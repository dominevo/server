/**
 * What each control of a tile asks of the hub, from what the hub offers on that tile. `null` where it
 * offers nothing: the drawing is then given no callback. Pure.
 */
import {
  type DeviceTile,
  TILE_SECONDARY_VALUE_ACTION,
  type TileRowAction,
  widgetMovesByNumber,
} from '@dominevo/types'
import { MODES, type Mode, ownAction } from '../../dashboards/model/alarm-modes'
import { pressesOf, secondaryOf, stepperOf } from '../../dashboards/model/large-form'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { mainAction, unitsOf } from '../../dashboards/model/tile-controls'

const askOf = ({ command, label, confirm, needsInput }: TileRowAction): TileAsk => ({
  command,
  label: label.text,
  confirm,
  needsInput,
})

/** The hub gates what this person may only look at, and offers nothing else on it. */
export const onlyLooked = (tile: DeviceTile): boolean =>
  tile.primaryGated && unitsOf(tile).length === 0

export function mainAsk(tile: DeviceTile): TileAsk | null {
  const main = mainAction(tile)
  return main ? askOf(main) : null
}

/** A number sent along the bar of a tile. A cover that moves by its buttons only takes none. */
export function levelAsk(tile: DeviceTile): ((value: number) => TileAsk) | null {
  const moves = secondaryOf(tile, 'position')
    ? widgetMovesByNumber(tile) && pressesOf(tile).length > 0
      ? ('position' as const)
      : null
    : (['level', 'speed'] as const).find((one) => stepperOf(tile, one) !== undefined)
  if (!moves) return null
  const command = { via: 'run', action: TILE_SECONDARY_VALUE_ACTION[moves] } as const
  return (value) => ({ command, label: tile.name, value })
}

/** A button of a player, by the icon it is drawn with. */
export function buttonAsk(tile: DeviceTile, icon: string): TileAsk | null {
  const part = pressesOf(tile).find((one) => one.type === 'action' && one.icon === icon)
  return part?.type === 'action' ? askOf(part) : null
}

const isMode = (id: string): id is Mode => Object.hasOwn(MODES, id)

export function modeAsk(tile: DeviceTile, id: string): TileAsk | null {
  const own = isMode(id) ? ownAction(id, tile) : null
  if (!own) return null
  const ask = askOf(own)
  // A panel that wants a code takes it on every way in: the tile says so on its main action.
  return tile.primary?.needsInput === true ? { ...ask, needsInput: true } : ask
}
