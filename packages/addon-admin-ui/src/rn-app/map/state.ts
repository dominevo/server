/** The words, the colour and the state of a device's tile. */
import type { DeviceTile } from '@dominevo/types'
import { rewritten } from '../../dashboards/model/tenths'
import { textSetting } from '../../dashboards/model/widget-name'
import { LOOK_ONLY } from '../look-only'
import type { TileState, TileTone } from '../tiles/types'
import type { MapContext } from './context'

export function stateOf(
  { stale, text }: MapContext,
  status: TileState['status'] = 'ok',
): TileState {
  return {
    status,
    readOnly: LOOK_ONLY,
    ...(stale && { stale: true, statusWord: text('dashboardsApp.tile.old') }),
  }
}

export const statusOf = ({ state }: DeviceTile): TileState['status'] => {
  if (state === 'offline') return 'offline'
  return state === 'unknown' ? 'unknown' : 'ok'
}

export const tileState = (context: MapContext, tile: DeviceTile): TileState =>
  stateOf(context, statusOf(tile))

export const nameOf = ({ widget }: MapContext, tile: DeviceTile): string =>
  textSetting(widget, 'title') ?? tile.name

/** The words of the hub for its state; its reading where it has one and is not off. */
export function lineOf({ text, language }: MapContext, tile: DeviceTile): string {
  if (tile.state === 'offline') return tile.stateText.text || text('dashboardsApp.tile.offline')
  if (tile.state === 'unknown') return text('dashboardsApp.tile.unknown')
  const value = tile.value?.text ?? ''
  const said = value === '' || value === '—' || tile.state === 'off' ? tile.stateText.text : value
  return rewritten(said, language)
}

export const iconOf = ({ widget }: MapContext, tile: DeviceTile): string => {
  if (tile.state === 'offline') return 'wifi-off'
  return widget.look?.icon ?? tile.icon
}

/** The colour of the hub, filled where it says the device is lit. */
export function toneOfTile({ widget }: MapContext, tile: DeviceTile): TileTone {
  const lit = tile.lit === true && tile.tone !== 'muted'
  const resting = !lit && tile.tone !== 'danger' && tile.tone !== 'warning'
  const accent = resting ? widget.look?.accent : undefined
  if (accent !== undefined) return accent === 'primary' ? 'accentDim' : accent
  switch (tile.tone) {
    case 'muted':
      return 'neutral'
    case 'primary':
      return lit ? 'accent' : 'accentDim'
    default:
      return tile.tone
  }
}
