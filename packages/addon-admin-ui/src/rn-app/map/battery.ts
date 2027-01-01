/** The battery of a device as a plain tile: how full it is. A level nobody measured is never a zero. */
import type { TileRead } from '../../dashboards/data/page-tiles'
import { batteryTone } from '../../dashboards/model/battery'
import { withUnit } from '../../dashboards/model/tenths'
import type { BatteryRead } from '../page/use-battery-values'
import type { TileTone } from '../tiles/types'
import type { MapContext } from './context'
import type { Drawn } from './drawn'
import { missingTile, quietTile } from './plain'
import { nameOf } from './state'

const NOT_READ = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
} as const

const TONES: Readonly<Record<ReturnType<typeof batteryTone>, TileTone>> = {
  muted: 'neutral',
  warning: 'warning',
  danger: 'danger',
}

export function batteryTile(context: MapContext, read: TileRead, battery: BatteryRead): Drawn {
  if (read.status !== 'ok') return missingTile(context, read.status)
  const { text, language } = context
  const { tile } = read
  const name = nameOf(context, tile)
  const icon = context.widget.look?.icon ?? 'battery'
  if (tile.state === 'offline') {
    const line = tile.stateText.text || text('dashboardsApp.tile.offline')
    return quietTile(context, { name, line, icon: 'wifi-off' }, 'unknown')
  }
  if (battery.status !== 'ok') {
    return quietTile(context, { name, line: text(NOT_READ[battery.status]), icon }, 'unknown')
  }
  const { percent } = battery
  if (percent === null) {
    return quietTile(context, { name, line: text('dashboardsApp.tile.unknown'), icon }, 'unknown')
  }
  const tone = batteryTone(percent)
  const drawn = quietTile(context, {
    name,
    line: withUnit(percent, '%', language),
    icon: context.widget.look?.icon ?? (tone === 'muted' ? 'battery' : 'battery-low'),
  })
  return drawn.kind === 'base' ? { ...drawn, data: { ...drawn.data, tone: TONES[tone] } } : drawn
}
