/** The parts of a player: its volume and the mute that stands beside it. Pure. */
import type { DeviceTile, TileRowUnit } from '@dominevo/types'
import { isPress, type PressPart } from '../../model/large-form'
import { unitsOf } from '../../model/tile-controls'

/** The unit of the volume: its bar is drawn from the stepper. */
export const isVolume = ({ parts }: TileRowUnit): boolean =>
  parts.some(({ type }) => type === 'stepper')

export const muteOf = (tile: DeviceTile): readonly PressPart[] =>
  unitsOf(tile).find(isVolume)?.parts.filter(isPress) ?? []
