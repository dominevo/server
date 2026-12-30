/** The tile of a device, by what the hub offers on it and by the room the widget gives it. */
import type { DeviceTile, NowPlayingView } from '@dominevo/types'
import { alarmTile, locked } from './alarm'
import { cameraTile } from './camera'
import { climateTile } from './climate'
import type { DayTrend, MapContext } from './context'
import type { Drawn } from './drawn'
import { blindsTile, levelOf, sliderTile } from './level'
import { mediaTile, transportOf } from './media'
import { baseTile } from './plain'
import { sensorTile } from './sensor'

/** What is read of a device beside its tile. */
export interface Beside {
  readonly trend: DayTrend | null
  readonly playing?: NowPlayingView | null
}

export function deviceTile(context: MapContext, tile: DeviceTile, beside: Beside): Drawn {
  const { trend, playing = null } = beside
  const { w, h } = context.size
  if (tile.kind === 'alarm') return alarmTile(context, tile)
  if (tile.kind === 'camera') return cameraTile(context, tile)
  if (tile.kind === 'lock' || tile.guarded) return locked(context, tile)
  if (tile.kind === 'sensor-measurement') return sensorTile(context, tile, trend)
  if (tile.kind === 'sensor-binary') {
    const wrong = tile.tone === 'warning' || tile.tone === 'danger'
    return wrong ? sensorTile(context, tile, null) : baseTile(context, tile)
  }
  if (tile.thermal) return climateTile(context, tile, tile.thermal)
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
