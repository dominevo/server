/**
 * The lights of a room taken together: how many are on, and what one press or one bar asks of each.
 * Only what the hub offers this person on each tile is asked, one command for each light. Pure.
 */
import {
  type DeviceTile,
  TILE_SECONDARY_VALUE_ACTION,
  type TileRowAction,
  type TileRowPart,
} from '@dominevo/types'
import { secondaryOf, stepperOf } from '../large/large-form'
import { unitsOf } from '../tile-controls'
import type { TileAsk } from '../use-tile-commands'
import { isSilent, type RoomDevice } from './room-tiles'

export interface DeviceAsk extends RoomDevice {
  readonly ask: TileAsk
}

export const lampsOf = (devices: readonly RoomDevice[]): readonly RoomDevice[] =>
  devices.filter(({ tile }) => tile.kind === 'light')

const isOn = ({ tile }: RoomDevice): boolean => tile.state === 'on'

const buttonsOf = (part: TileRowPart): readonly TileRowAction[] => {
  if (part.type === 'action') return [part]
  return part.type === 'toggle' ? [part.turnOn, part.turnOff] : []
}

/** What the hub offers this person for it; never something it wants to ask about first. */
function offered(tile: DeviceTile, id: 'turnOn' | 'turnOff'): TileRowAction | undefined {
  return unitsOf(tile)
    .flatMap(({ parts }) => parts.flatMap(buttonsOf))
    .find(
      ({ command, confirm, needsInput }) =>
        command.via === 'run' && command.action === id && !confirm && needsInput !== true,
    )
}

function turned(lamps: readonly RoomDevice[], id: 'turnOn' | 'turnOff'): readonly DeviceAsk[] {
  return lamps.flatMap((lamp) => {
    const action = offered(lamp.tile, id)
    if (!action || lamp.tile.state === 'offline') return []
    return [{ ...lamp, ask: { command: action.command, label: action.label.text } }]
  })
}

/** What the brightness of the lights of a room is, and which of them it is of. */
interface Brightness {
  /** The mean of those that are on; `null` = none of them says. */
  readonly value: number | null
  /** Those a new one is sent to; none for who may only look. */
  readonly lamps: readonly RoomDevice[]
}

export interface LampsSummary {
  readonly total: number
  readonly on: number
  /** Unreachable, or their state is not known: never counted as off. */
  readonly silent: number
  /** What one press asks for, and of which lights; `null` = nothing this person can press. */
  readonly power: { readonly turnsOn: boolean; readonly asks: readonly DeviceAsk[] } | null
  /** `null` = none of the lights has a brightness. */
  readonly brightness: Brightness | null
}

function powerOf(lamps: readonly RoomDevice[]): LampsSummary['power'] {
  const turnsOn = !lamps.some(isOn)
  const asks = turnsOn
    ? turned(lamps, 'turnOn')
    : // One whose state is not known may be on.
      turned(
        lamps.filter(({ tile }) => tile.state !== 'off'),
        'turnOff',
      )
  return asks.length > 0 ? { turnsOn, asks } : null
}

const levelOf = ({ tile }: RoomDevice): number | null =>
  secondaryOf(tile, 'level')?.value ?? stepperOf(tile, 'level')?.value ?? null

const mean = (values: readonly number[]): number | null =>
  values.length === 0
    ? null
    : Math.round(values.reduce((all, value) => all + value, 0) / values.length)

function brightnessOf(lamps: readonly RoomDevice[]): Brightness | null {
  const answering = lamps.filter(({ tile }) => !isSilent(tile))
  const mine = answering.filter(({ tile }) => stepperOf(tile, 'level'))
  // The value alone is also sent to who may not change it.
  const seen = mine.length > 0 ? mine : answering.filter(({ tile }) => secondaryOf(tile, 'level'))
  if (seen.length === 0) return null
  const lit = seen.filter(isOn)
  const value = lit.length === 0 ? 0 : mean(lit.flatMap((lamp) => levelOf(lamp) ?? []))
  if (mine.length === 0) return { value, lamps: [] }
  return { value, lamps: lit.length === 0 ? mine : lit }
}

export function lampsSummary(lamps: readonly RoomDevice[]): LampsSummary {
  return {
    total: lamps.length,
    on: lamps.filter(isOn).length,
    silent: lamps.filter(({ tile }) => isSilent(tile)).length,
    power: powerOf(lamps),
    brightness: brightnessOf(lamps),
  }
}

/**
 * What a brightness asks of each light: those that are on take it. With none on it turns the room on,
 * so a light without a brightness is switched on beside the others; and zero turns everything off.
 */
export function brightnessAsks(
  lamps: readonly RoomDevice[],
  value: number,
  label: string,
): readonly DeviceAsk[] {
  const { brightness, on } = lampsSummary(lamps)
  if (!brightness || brightness.lamps.length === 0) return []
  if (value <= 0)
    return turned(
      lamps.filter(({ tile }) => tile.state !== 'off'),
      'turnOff',
    )
  const dimmed = brightness.lamps.map((lamp) => ({
    ...lamp,
    ask: {
      command: { via: 'run' as const, action: TILE_SECONDARY_VALUE_ACTION.level },
      label,
      value,
    },
  }))
  const plain = lamps.filter(({ tile }) => tile.state === 'off' && !stepperOf(tile, 'level'))
  return on > 0 ? dimmed : [...dimmed, ...turned(plain, 'turnOn')]
}
