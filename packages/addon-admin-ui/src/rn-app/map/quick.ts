/** A player in the remote style of its widget: its name and state, and the keys its size has room for. */
import type { DeviceTile } from '@dominevo/types'
import { widgetStyleOf } from '@dominevo/types/client'
import { onlyLooked } from '../commands/offered'
import { drawnDevice } from '../../dashboards/model/containers'
import { canHaveStyle } from '../../dashboards/model/style-sizes'
import type { QuickWords } from '../tiles/QuickTile'
import type { MapContext } from './context'
import type { Drawn } from './drawn'
import {
  drawsKeys,
  KEY_WORDS,
  liveKeys,
  maybeOff,
  quickFormOf,
  quickKeySet,
  restsOf,
} from '../../dashboards/model/quick-keys'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

/** A widget set to this style, of a player that has a remote this person may use. */
export const isQuick = ({ widget }: Pick<MapContext, 'widget'>, tile: DeviceTile): boolean =>
  canHaveStyle(widget) &&
  widgetStyleOf(widget.look) === 'remote' &&
  tile.remote === true &&
  !onlyLooked(tile)

function wordsOf({ text }: MapContext): QuickWords {
  return Object.fromEntries(
    Object.entries(KEY_WORDS).map(([role, key]) => [role, text(`dashboardsApp.quick.${key}`)]),
  )
}

/**
 * `roles` = what the layout of the device offers; `null` while the hub has not said. `null` as the
 * answer: the hub said, and this size has no key of that layout, so there is nothing of a remote to
 * draw and the tile is the simple one of its size.
 */
export function quickTile(
  context: MapContext,
  tile: DeviceTile,
  roles: ReadonlySet<string> | null,
): Drawn | null {
  const form = quickFormOf(context.size)
  const keys = quickKeySet(form, roles ?? new Set(), maybeOff(tile.state))
  if (roles !== null && !drawsKeys(keys)) return null
  const live = liveKeys({ state: tile.state, stale: context.stale }, keys)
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
      keys,
      rests: restsOf(live, keys),
      words: wordsOf(context),
    },
  }
}
