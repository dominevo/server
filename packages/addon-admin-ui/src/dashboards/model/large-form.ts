/**
 * Which large control a tile has, and the sizes it is drawn at. Pure, and decided by what the hub
 * offers on the tile, never by the type of the device: a tile that offers none stays a plain one.
 */
import {
  type DeviceTile,
  TILE_SECONDARY_VALUE_ACTION,
  type TileRowPart,
  type TileSecondary,
} from '@dominevo/types'
import type { GridSize } from './layout'
import { unitsOf } from './tile-controls'

export type LargeForm = 'level' | 'position' | 'speed' | 'thermal' | 'player' | 'alarm' | 'buttons'

const TALL: GridSize = { w: 2, h: 3 }
const WIDE: GridSize = { w: 4, h: 2 }

/** The smallest sizes of a form; it takes all the room of a larger one. */
const SIZES: Readonly<Record<LargeForm, readonly GridSize[]>> = {
  level: [TALL],
  position: [TALL],
  speed: [TALL],
  thermal: [TALL, WIDE],
  player: [{ w: 4, h: 3 }],
  alarm: [WIDE],
  buttons: [{ w: 2, h: 2 }],
}

type SecondaryOf<T extends TileSecondary['type']> = Extract<TileSecondary, { readonly type: T }>

export function secondaryOf<T extends TileSecondary['type']>(
  tile: DeviceTile,
  type: T,
): SecondaryOf<T> | undefined {
  return tile.secondary.find((one): one is SecondaryOf<T> => one.type === type)
}

export type StepperPart = Extract<TileRowPart, { readonly type: 'stepper' }>

export const stepperOf = (
  tile: DeviceTile,
  type: 'level' | 'speed' | 'setpoint',
): StepperPart | undefined =>
  unitsOf(tile)
    .flatMap(({ parts }) => parts)
    .find(
      (part): part is StepperPart =>
        part.type === 'stepper' &&
        part.command.via === 'run' &&
        part.command.action === TILE_SECONDARY_VALUE_ACTION[type],
    )

/** What is pressed for one thing: a button, or a switch with the state it carries. */
export type PressPart = Extract<TileRowPart, { readonly type: 'action' | 'toggle' }>

export const isPress = (part: TileRowPart): part is PressPart =>
  part.type === 'action' || part.type === 'toggle'

export const pressesOf = (tile: DeviceTile): readonly PressPart[] =>
  unitsOf(tile).flatMap(({ parts }) => parts.filter(isPress))

/** The one of the three buttons of a cover that is not a direction. */
export const isStop = (part: PressPart): boolean =>
  part.type === 'action' && part.command.via === 'run' && part.command.action === 'stop'

/**
 * What a cover shows of its buttons in a column beside its bar: two cells high there is room for two,
 * the directions, and while it moves what ends that.
 */
export function coverPresses(tile: DeviceTile, cellsHigh: number): readonly PressPart[] {
  const presses = pressesOf(tile)
  if (cellsHigh > 2) return presses
  const stop = presses.filter(isStop)
  return tile.state === 'moving' && stop.length > 0 ? stop : presses.filter((part) => !isStop(part))
}

export type ChoicePart = Extract<TileRowPart, { readonly type: 'choice' }>

export const choiceOf = (tile: DeviceTile): ChoicePart | undefined =>
  unitsOf(tile)
    .flatMap(({ parts }) => parts)
    .find((part): part is ChoicePart => part.type === 'choice')

/**
 * A camera has the accent of a player too, and offers nothing the hub can run: its picture is taken
 * by a phone. A player has a command of its own, or at least its remote.
 */
const isPlayer = (tile: DeviceTile): boolean =>
  tile.accent === 'media' &&
  tile.primary?.local !== true &&
  (tile.remote === true || unitsOf(tile).length > 0)

export function formOf(tile: DeviceTile): LargeForm | null {
  if (tile.state === 'offline' || tile.state === 'unknown') return null
  if (isPlayer(tile)) return 'player'
  if (tile.accent === 'safety' && tile.guarded) {
    // The code of an alarm is typed in its own card, which the main action of the plain tile opens.
    if (tile.primary?.needsInput === true) return null
    const offers = secondaryOf(tile, 'modes') !== undefined || pressesOf(tile).length > 0
    return offers ? 'alarm' : null
  }
  if (tile.thermal !== undefined) return 'thermal'
  if (secondaryOf(tile, 'position')) return 'position'
  // The value alone is also sent to who may not change it: a bar needs its command.
  if (stepperOf(tile, 'speed')) return 'speed'
  if (stepperOf(tile, 'level')) return 'level'
  const parts = unitsOf(tile).flatMap((unit) => unit.parts)
  // Buttons alone would leave out a stepper or a list: that tile stays the plain one.
  return parts.length > 0 && parts.every(isPress) ? 'buttons' : null
}

/** The sizes a device can be made large at; none for one without a large control. */
export function largeSizesOf(tile: DeviceTile): readonly GridSize[] {
  const form = formOf(tile)
  return form === null ? [] : SIZES[form]
}

/** `null` where the tile stays a plain one: it has no large control, or no room for it. */
export function largeFormFor(tile: DeviceTile, { w, h }: GridSize): LargeForm | null {
  const form = formOf(tile)
  if (form === null) return null
  return SIZES[form].some((size) => size.w <= w && size.h <= h) ? form : null
}
