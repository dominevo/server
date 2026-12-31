/** A player in the remote style of its widget: its name and state, and the keys its size has room for. */
import type { DeviceTile } from '@dominevo/types'
import { widgetStyleOf } from '@dominevo/types/client'
import { onlyLooked } from '../commands/offered'
import { drawnDevice } from '../../dashboards/model/containers'
import { canHaveStyle } from '../../dashboards/model/style-sizes'
import type { QuickWords } from '../tiles/QuickTile'
import type { MapContext } from './context'
import type { Drawn } from './drawn'
import { quickFormOf, quickKeySet } from './quick-keys'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

/** A widget set to this style, of a player that has a remote this person may use. */
export const isQuick = ({ widget }: Pick<MapContext, 'widget'>, tile: DeviceTile): boolean =>
  canHaveStyle(widget) &&
  widgetStyleOf(widget.look) === 'remote' &&
  tile.remote === true &&
  !onlyLooked(tile)

const WORD_KEYS = {
  volume: 'volume',
  channel: 'channel',
  power: 'power',
  power_on: 'power',
  power_off: 'power',
  volume_up: 'volumeUp',
  volume_down: 'volumeDown',
  channel_up: 'channelUp',
  channel_down: 'channelDown',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  ok: 'ok',
  home: 'home',
} as const

function wordsOf({ text }: MapContext): QuickWords {
  return Object.fromEntries(
    Object.entries(WORD_KEYS).map(([role, key]) => [role, text(`dashboardsApp.quick.${key}`)]),
  )
}

/** `roles` = what the layout of the device offers; `null` while the hub has not said. */
export function quickTile(
  context: MapContext,
  tile: DeviceTile,
  roles: ReadonlySet<string> | null,
): Drawn {
  const form = quickFormOf(context.size)
  return {
    kind: 'quick',
    data: {
      ...tileState(context, tile),
      size: context.size,
      name: nameOf(context, tile),
      line: lineOf(context, { ...tile, value: null }),
      icon: iconOf(context, tile),
      tone: toneOfTile(context, tile),
      deviceId: drawnDevice(tile, context.widget.devices[0] ?? tile.authority),
      form,
      keys: quickKeySet(form, roles ?? new Set(), tile.state === 'off'),
      words: wordsOf(context),
    },
  }
}
