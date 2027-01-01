/**
 * The battery of a device: its tile fills as far as it is full, and says when it charges. A level
 * nobody measured is never a zero.
 */
import { batteryTone } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { binaryIsLow } from '../../dashboards/model/battery'
import { withUnit } from '../../dashboards/model/tenths'
import type { BatteryRead } from '../page/use-battery-values'
import type { TileTone } from '../tiles/types'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { missingTile, quietTile } from './plain'
import { nameOf, stateOf } from './state'

const NOT_READ = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
} as const

/** The tone of the web's battery widget, as a tile of this app paints it. */
const TONES: Readonly<Record<ReturnType<typeof batteryTone>, TileTone>> = {
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  primary: 'accent',
  heat: 'heat',
  info: 'info',
  muted: 'neutral',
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
  const { percent, charge, binary } = battery
  if (percent === null) {
    return quietTile(context, { name, line: text('dashboardsApp.tile.unknown'), icon }, 'unknown')
  }
  if (binary) {
    // No number was measured: a word, and no bar that would draw one.
    const low = binaryIsLow(percent)
    const drawn = quietTile(context, {
      name,
      line: text(`dashboardsApp.battery.${low ? 'low' : 'normal'}`),
      icon: context.widget.look?.icon ?? (low ? 'battery-low' : 'battery'),
    })
    return drawn.kind === 'base' && low
      ? { ...drawn, data: { ...drawn.data, tone: 'warning' } }
      : drawn
  }
  const tone = batteryTone(percent)
  const value = withUnit(percent, '%', language)
  const line = charge === null ? value : text(`dashboardsApp.battery.${charge}`, { value })
  const low = tone === 'warning' || tone === 'danger' ? tone : null
  const painted = low ?? (tone === 'success' ? tone : null)
  const own = context.widget.look?.icon ?? (low === null ? 'battery' : 'battery-low')
  if (context.size.w === 1) {
    // One cell stacks its icon over its words: there is no row to fill.
    const drawn = quietTile(context, { name, line: value, icon: own })
    return drawn.kind === 'base' ? { ...drawn, data: { ...drawn.data, tone: TONES[tone] } } : drawn
  }
  return {
    kind: 'slider',
    data: {
      ...stateOf(context),
      size: drawingSize(context.size, 1),
      name,
      line,
      icon: own,
      tone: TONES[tone],
      value: percent,
      min: 0,
      max: 100,
      step: 1,
      dragLine: '{value}%',
      ...(painted !== null && { alert: painted }),
    },
  }
}
