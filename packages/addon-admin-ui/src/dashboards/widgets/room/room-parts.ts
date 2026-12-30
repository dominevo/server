/** What the tile of a room is about, read from the tiles of its devices. Pure. */
import type { DeviceTile } from '@dominevo/types'
import { movesByNumber } from '../../detail/detail-asks'
import { lampsOf } from '../../model/lamps'
import { isSilent, type RoomDevice } from '../../model/room-tiles'
import { sectionFacts, type WriteNumber } from '../section-facts'

/** What closes a window or gives shade. A door, a gate or a garage lets people in: it is not here. */
const SHADES: ReadonlySet<string> = new Set(['shutter', 'blind', 'curtain', 'awning'])

const isShade = ({ tile }: RoomDevice): boolean =>
  tile.kind === 'cover' && SHADES.has(tile.role) && !tile.guarded && movesByNumber(tile)
const isContact = ({ tile }: RoomDevice): boolean =>
  tile.kind === 'sensor-binary' && tile.role === 'contact'

export interface RoomParts {
  readonly lamps: readonly RoomDevice[]
  readonly climates: readonly RoomDevice[]
  readonly shades: readonly RoomDevice[]
  readonly temperature: string | null
  /** Doors and windows that are open: a contact does not say which of the two it is on. */
  readonly open: number
  /** Those of the above of which nobody knows how they are. */
  readonly silent: number
}

export function roomPartsOf(devices: readonly RoomDevice[], write: WriteNumber): RoomParts {
  const lamps = lampsOf(devices)
  const climates = devices.filter(({ tile }) => tile.kind === 'climate')
  const shades = devices.filter(isShade)
  const contacts = devices.filter(isContact)
  const facts = sectionFacts(
    devices.map(({ tile }) => tile),
    1,
    write,
  )
  return {
    lamps,
    climates,
    shades,
    temperature: facts.find(({ kind }) => kind === 'temperature')?.text ?? null,
    open: contacts.filter(({ tile }) => tile.state === 'open').length,
    silent: [...lamps, ...climates, ...shades, ...contacts].filter(({ tile }) => isSilent(tile))
      .length,
  }
}

/** What a thermostat is asked for; one of two targets, or without any, says how warm it is. */
const targetOf = ({ thermal }: DeviceTile): readonly number[] => {
  if (!thermal) return []
  if (thermal.targetRange) return [thermal.targetRange.low, thermal.targetRange.high]
  const value = thermal.target ?? thermal.current
  return value === null ? [] : [value]
}

export interface TargetRange {
  readonly low: number
  readonly high: number
}

/** From the lowest target to the highest; `null` = none of them says. */
export function targetsOf(climates: readonly RoomDevice[]): TargetRange | null {
  const targets = climates.flatMap(({ tile }) => (isSilent(tile) ? [] : targetOf(tile)))
  return targets.length === 0 ? null : { low: Math.min(...targets), high: Math.max(...targets) }
}

export const openShades = (shades: readonly RoomDevice[]): number =>
  shades.filter(({ tile }) => !isSilent(tile) && tile.state !== 'closed').length
