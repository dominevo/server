/**
 * The question a control of a detail asks, and the controls a detail only shows. A detail carries the
 * question of an action; a toggle and a slider carry none, so the two that matter are named here with
 * the rules of the hub: a siren that starts asks, and a way in takes no position.
 */
import {
  controlAskOf,
  type DetailControl,
  type DeviceTile,
  type TileConfirm,
  type TileIdentity,
  widgetMovesByNumber,
} from '@dominevo/types'

type ControlOf<K extends DetailControl['kind']> = Extract<DetailControl, { readonly kind: K }>

const identityOf = ({ kind, role }: DeviceTile): TileIdentity => ({ kind, role })

export function askOfAction(
  tile: DeviceTile,
  { id, confirm }: ControlOf<'action'>,
): TileConfirm | 'action' | null {
  const ask = controlAskOf(identityOf(tile), id, confirm)
  // This is the opened device: a question without a tile word is asked in the action's own words.
  return ask.opensDevice ? 'action' : ask.confirm
}

/** Only what silences a siren runs at once: a state nobody knows may be the silent one. */
export const askOfToggle = (tile: DeviceTile, { on }: ControlOf<'toggle'>): TileConfirm | null =>
  tile.kind === 'siren' && on !== true ? 'siren' : null

export const movesByNumber = (tile: DeviceTile): boolean => widgetMovesByNumber(identityOf(tile))
