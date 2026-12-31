/** A thermostat or a water heater in the control style. */
import type { DeviceTile, TileThermal } from '@dominevo/types'
import { choiceOf, secondaryOf, stepperOf } from '../../dashboards/model/large-form'
import { withUnit } from '../../dashboards/model/tenths'
import type { Face } from '../tiles/ControlTile'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { CLIMATE_ICONS } from './mode-icons'
import { iconOf, lineOf, nameOf, tileState, toneOfTile } from './state'

export const STEP_DOWN = 'step:down'
export const STEP_UP = 'step:up'

/** The range of the ring where the device does not say its own. */
const USUAL = { min: 10, max: 30 }
const WIDE = 4
/** More modes than these are one button that opens them: in one row, and in two columns. */
const IN_ROW = 4
const IN_GRID = 6

const step = (id: string, icon: string, label: string): Face => ({
  id,
  icon,
  label,
  main: false,
  on: false,
})

function modesOf(tile: DeviceTile, tall: boolean): { all: readonly Face[]; one: Face | null } {
  const choice = choiceOf(tile)
  if (!choice) return { all: [], one: null }
  const pictured = choice.options.every(({ value }) => Object.hasOwn(CLIMATE_ICONS, value))
  const all = choice.options.map(({ value, label }): Face => {
    const current = value === choice.current
    // A mode without a picture of its own is said in words.
    const word = tall ? ('under' as const) : pictured ? undefined : ('under' as const)
    return {
      id: value,
      icon: pictured ? (CLIMATE_ICONS[value] ?? '') : '',
      label: label.text,
      main: current,
      on: current,
      held: current,
      ...(word && { word }),
    }
  })
  const current = all.find((face) => face.on) ?? all[0]
  const one = current ? { ...current, held: false, word: 'beside' as const } : null
  return { all: all.length > (tall ? IN_GRID : IN_ROW) ? [] : all, one }
}

/** `null` where its target cannot be set by one number: it is drawn as without the style. */
export function climateControl(
  context: MapContext,
  tile: DeviceTile,
  thermal: TileThermal,
): Drawn | null {
  const { size, text, language, aimed } = context
  const stepper = stepperOf(tile, 'setpoint')
  if (!stepper || size.w < 2) return null
  const goal = aimed ?? thermal.target ?? stepper.value
  if (goal === null) return null
  const written = (value: number): string => withUnit(value, thermal.unit, language)
  const range = secondaryOf(tile, 'setpoint') ?? USUAL
  const wide = size.w >= WIDE
  const modes = modesOf(tile, size.h > 2)
  return {
    kind: 'control-climate',
    data: {
      ...tileState(context, tile),
      size: drawingSize(size, 3),
      name: nameOf(context, tile),
      // The temperatures are on the dial: the head says what it is doing.
      line: lineOf(context, { ...tile, value: null }),
      value: '',
      icon: iconOf(context, tile),
      tone: toneOfTile(context, tile),
      target: written(goal),
      now:
        thermal.current === null
          ? ''
          : text('dashboardsApp.tile.now', { value: written(thermal.current) }),
      current: thermal.current,
      goal,
      min: range.min,
      max: range.max,
      down: step(STEP_DOWN, 'minus', text('dashboardsApp.tile.lower')),
      up: step(STEP_UP, 'plus', text('dashboardsApp.tile.raise')),
      modes: wide && size.h > 1 ? modes.all : [],
      mode: wide ? modes.one : null,
    },
  }
}
