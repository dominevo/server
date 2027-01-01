/** The tile of a device, by what the hub offers on it and by the room the widget gives it. */
import type { DeviceTile, NowPlayingView } from '@dominevo/types'
import { onlyLooked } from '../commands/offered'
import { alarmTile, locked } from './alarm'
import { cameraTile } from './camera'
import { climateTile } from './climate'
import type { DayTrend, MapContext } from './context'
import { controlTile } from './control'
import type { Drawn } from './drawn'
import { blindsTile, levelOf, sliderTile } from './level'
import { mediaTile, transportOf } from './media'
import { baseTile } from './plain'
import { isQuick, quickTile } from './quick'
import { remoteTile } from './remote'
import { sensorTile } from './sensor'

const REMOTE_CELLS = 4

/** What is read of a device beside its tile. */
export interface Beside {
  readonly trend: DayTrend | null
  readonly playing?: NowPlayingView | null
  /** The keys the remote of the player has, where the widget is in the remote style. */
  readonly roles?: ReadonlySet<string> | null
}

/** Four by four of a player whose remote may be used: the keys are on the page. */
const hasRemoteRoom = ({ size }: MapContext, tile: DeviceTile): boolean =>
  size.w >= REMOTE_CELLS &&
  size.h >= REMOTE_CELLS &&
  tile.remote === true &&
  tile.state !== 'offline' &&
  !onlyLooked(tile)

export function deviceTile(context: MapContext, tile: DeviceTile, beside: Beside): Drawn {
  const { trend, playing = null } = beside
  const { w, h } = context.size
  if (tile.kind === 'alarm') return alarmTile(context, tile)
  if (tile.kind === 'camera') return cameraTile(context, tile)
  // Four by four stays the whole remote on the page.
  if (isQuick(context, tile) && !hasRemoteRoom(context, tile)) {
    return quickTile(context, tile, beside.roles ?? null) ?? baseTile(context, tile)
  }
  // Before the lock: a garage door in this style shows its buttons, and each of them asks.
  const controls = controlTile(context, tile, playing)
  if (controls) return controls
  if (tile.kind === 'lock' || tile.guarded) return locked(context, tile)
  if (tile.kind === 'sensor-measurement') return sensorTile(context, tile, trend)
  if (tile.kind === 'sensor-binary') {
    const wrong = tile.tone === 'warning' || tile.tone === 'danger'
    return wrong ? sensorTile(context, tile, null) : baseTile(context, tile)
  }
  if (tile.thermal) return climateTile(context, tile, tile.thermal)
  if (hasRemoteRoom(context, tile)) return remoteTile(context, tile)
  if (w >= 2 && tile.kind === 'media' && transportOf(tile).length > 0) {
    return mediaTile(context, tile, playing)
  }
  const level = levelOf(tile)
  if (w >= 2 && level !== undefined && tile.state !== 'offline') {
    return tile.kind === 'cover' && h >= 2
      ? blindsTile(context, tile)
      : sliderTile(context, tile, level)
  }
  return baseTile(context, tile)
}
