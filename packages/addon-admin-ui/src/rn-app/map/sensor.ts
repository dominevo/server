/** A reading as a big number with its day behind it, or a sensor that says something is wrong. */
import type { DeviceTile } from '@dominevo/types'
import { rewritten, withUnit } from '../../dashboards/model/tenths'
import { chartedReadingOf } from '../../dashboards/model/tile-reading'
import { type DayTrend, drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { baseTile } from './plain'
import { lineOf, nameOf, tileState } from './state'

function rangeOf({ text, language }: MapContext, trend: DayTrend): string {
  const low = withUnit(trend.low, trend.unit, language)
  const high = withUnit(trend.high, trend.unit, language)
  return trend.other === null
    ? text('dashboardsApp.tile.today', { low, high })
    : `${trend.other}: ${low} – ${high}`
}

export function sensorTile(context: MapContext, tile: DeviceTile, trend: DayTrend | null): Drawn {
  if (context.size.w === 1) return baseTile(context, tile)
  const state = tileState(context, tile)
  // A yes-or-no sensor has no number: its state says it.
  const measures = tile.kind !== 'sensor-binary' && state.status === 'ok'
  const now = measures ? chartedReadingOf(tile, context.language).now : null
  const value = now === null ? null : rewritten(now, context.language)
  const warns = tile.tone === 'warning' || tile.tone === 'danger'
  const said = value === null ? lineOf(context, tile) : ''
  return {
    kind: 'value',
    data: {
      ...state,
      size: drawingSize(context.size, 2),
      title: nameOf(context, tile),
      value,
      line: value !== null && trend ? rangeOf(context, trend) : said,
      warns,
      ...(trend && {
        samples: trend.samples,
        trendLabel: context.text('dashboardsApp.tile.trend'),
      }),
    },
  }
}
