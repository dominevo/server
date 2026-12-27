/**
 * Which large control a tile has, and the sizes it is drawn at. Pure, and decided by what the hub
 * offers on the tile, never by the type of the device: a tile that offers none stays a plain one.
 */
import {
  type DeviceTile,
  TILE_SECONDARY_VALUE_ACTION,
  type TileRowAction,
  type TileRowPart,
  type TileSecondary,
} from '@dominevo/types'
import type { GridSize } from '../../model/layout'
import { unitsOf } from '../tile-controls'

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

/** The buttons of a tile, without its switches: those need the state they carry. */
export const actionsOf = (tile: DeviceTile): readonly TileRowAction[] =>
  unitsOf(tile).flatMap(({ parts }) => parts.filter((part) => part.type === 'action'))

export function formOf(tile: DeviceTile): LargeForm | null {
  if (tile.state === 'offline' || tile.state === 'unknown') return null
  if (tile.accent === 'media') return 'player'
  if (tile.accent === 'safety' && tile.guarded) {
    // An alarm that wants a code offers no mode here: its code is typed in its own card.
    const offers = secondaryOf(tile, 'modes') !== undefined || actionsOf(tile).length > 0
    return offers ? 'alarm' : null
  }
  if (tile.thermal !== undefined) return 'thermal'
  if (secondaryOf(tile, 'position')) return 'position'
  if (secondaryOf(tile, 'speed') ?? stepperOf(tile, 'speed')) return 'speed'
  if (secondaryOf(tile, 'level') ?? stepperOf(tile, 'level')) return 'level'
  return actionsOf(tile).length > 0 ? 'buttons' : null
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
