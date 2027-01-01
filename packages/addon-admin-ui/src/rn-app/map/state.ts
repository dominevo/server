/** The words, the colour and the state of a device's tile. */
import type { DeviceTile } from '@dominevo/types'
import { rewritten } from '../../dashboards/model/tenths'
import { textSetting } from '../../dashboards/model/widget-name'
import { onlyLooked } from '../commands/offered'
import type { TileState, TileTone } from '../tiles/types'
import type { MapContext } from './context'

export function stateOf(
  { stale, text }: MapContext,
  status: TileState['status'] = 'ok',
): TileState {
  return {
    status,
    ...(stale && { stale: true, statusWord: text('dashboardsApp.tile.old') }),
  }
}

export const statusOf = ({ state }: DeviceTile): TileState['status'] => {
  if (state === 'offline') return 'offline'
  return state === 'unknown' ? 'unknown' : 'ok'
}

/** The state of one device's tile, with what became of the last command sent to it. */
export function tileState(context: MapContext, tile: DeviceTile): TileState {
  const { command, text } = context
  const state = stateOf(context, command ?? statusOf(tile))
  return {
    ...state,
    ...(onlyLooked(tile) && { readOnly: true }),
    ...(command === 'running' && { statusWord: text('dashboardsApp.command.running') }),
    ...(command === 'failed' && { statusWord: text('dashboardsApp.command.notRun') }),
    ...(command === 'unsure' && { statusWord: text('dashboardsApp.command.outcomeUnknown') }),
  }
}

export const nameOf = ({ widget }: MapContext, tile: DeviceTile): string =>
  textSetting(widget, 'title') ?? tile.name

/** The words of the hub for its state; its reading where it has one and is not off. */
export function lineOf(
  { text, language }: Pick<MapContext, 'text' | 'language'>,
  tile: DeviceTile,
): string {
  if (tile.state === 'offline') return tile.stateText.text || text('dashboardsApp.tile.offline')
  if (tile.state === 'unknown') return text('dashboardsApp.tile.unknown')
  // An event button only ever "listens", and its tile holds no press to tell of.
  if (tile.kind === 'event-emitter') return ''
  const value = tile.value?.text ?? ''
  const said = value === '' || value === '—' || tile.state === 'off' ? tile.stateText.text : value
  return rewritten(said, language)
}

/** The part of the context the icon and the tone of a tile are read from. */
export type LookContext = Pick<MapContext, 'widget'>

export const iconOf = ({ widget }: LookContext, tile: DeviceTile): string => {
  if (tile.state === 'offline') return 'wifi-off'
  return widget.look?.icon ?? tile.icon
}

/** The colour of the hub, filled where it says the device is lit. */
export function toneOfHub(tile: DeviceTile): TileTone {
  const lit = tile.lit === true && tile.tone !== 'muted'
  switch (tile.tone) {
    case 'muted':
      return 'neutral'
    case 'primary':
      return lit ? 'accent' : 'accentDim'
    default:
      return tile.tone
  }
}

/** The same, or the accent the widget chose while its device is at rest. */
export function toneOfTile({ widget }: LookContext, tile: DeviceTile): TileTone {
  const lit = tile.lit === true && tile.tone !== 'muted'
  const resting = !lit && tile.tone !== 'danger' && tile.tone !== 'warning'
  const accent = resting ? widget.look?.accent : undefined
  if (accent === undefined) return toneOfHub(tile)
  return accent === 'primary' ? 'accentDim' : accent
}
