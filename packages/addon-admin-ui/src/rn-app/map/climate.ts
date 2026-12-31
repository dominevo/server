/** A thermostat or a water heater: the ring where it has the room, else its temperatures in a line. */
import type { DeviceTile, TileThermal } from '@dominevo/types'
import { secondaryOf } from '../../dashboards/model/large-form'
import { withUnit } from '../../dashboards/model/tenths'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { baseTile } from './plain'
import { lineOf, nameOf, tileState } from './state'

/** The range of the ring where the device does not say its own. */
const USUAL = { min: 10, max: 30 }

function goalOf(
  { language }: MapContext,
  { target, targetRange, unit }: TileThermal,
): string | null {
  if (target !== null) return withUnit(target, unit, language)
  if (targetRange === null) return null
  return `${withUnit(targetRange.low, unit, language)}–${withUnit(targetRange.high, unit, language)}`
}

export function climateTile(context: MapContext, tile: DeviceTile, thermal: TileThermal): Drawn {
  const { size, text, language } = context
  const measured =
    thermal.current === null ? null : withUnit(thermal.current, thermal.unit, language)
  const { aimed } = context
  const goal =
    aimed === undefined ? goalOf(context, thermal) : withUnit(aimed, thermal.unit, language)
  if (size.w < 2 || size.h < 2) {
    const both = [measured, goal].filter((one) => one !== null).join(' → ')
    return baseTile(context, tile, tile.state === 'off' || both === '' ? undefined : both)
  }
  const range = secondaryOf(tile, 'setpoint') ?? USUAL
  return {
    kind: 'climate',
    data: {
      ...tileState(context, tile),
      size: drawingSize(size, 2),
      title: nameOf(context, tile),
      value: measured,
      line:
        goal === null || tile.state === 'off' || tile.state === 'unknown'
          ? lineOf(context, { ...tile, value: null })
          : text('dashboardsApp.tile.towards', { value: goal }),
      current: thermal.current,
      min: range.min,
      max: range.max,
      tone: tile.tone === 'heat' || tile.tone === 'info' ? tile.tone : 'neutral',
      downLabel: text('dashboardsApp.tile.lower'),
      upLabel: text('dashboardsApp.tile.raise'),
    },
  }
}
