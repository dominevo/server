/**
 * What a caller who may run only SOME of a tile's commands is drawn (planning#1422).
 *
 * The primary of a known state is judged alone: a caller who may not run it gets the view-only tile
 * (the hub re-reads it). Past that, every action of an unknown state's pair and every part of every
 * row unit is judged for the caller, and only the allowed ones are drawn:
 *
 * - a pair left with several actions keeps them, left with ONE it becomes the tile's `primary` (the
 *   state stays `unknown`, `primaryToggle` and the opposite are dropped, so it never claims a side),
 *   left with none the tile is view-only;
 * - a row unit is kept whole or dropped whole: its parts stay together, so a unit with ONE part the
 *   caller may not run is dropped (a volume block without its mute would mislead).
 */
import {
  TILE_SECONDARY_VALUE_ACTION,
  type DeviceDetail,
  type DeviceTile,
  type TileAction,
  type TileSecondary,
  type TileRowCommand,
  type TileRowPart,
  type TileRowUnit,
} from '@dominevo/types'

/** `true` = the caller may run it, or it cannot be judged here (the run itself still refuses). */
export type MayRun = (
  command: TileRowCommand,
  value: number | string | undefined,
) => Promise<boolean>

export type TileVerdict =
  | { readonly kind: 'drawn'; readonly tile: DeviceTile }
  | { readonly kind: 'gated' }

interface Judged {
  readonly command: TileRowCommand
  readonly value: number | string | undefined
}

function judgedOf(part: TileRowPart): readonly Judged[] {
  switch (part.type) {
    case 'action':
      return [{ command: part.command, value: undefined }]
    case 'toggle':
      return [
        { command: part.turnOn.command, value: undefined },
        { command: part.turnOff.command, value: undefined },
      ]
    case 'stepper':
      return [{ command: part.command, value: part.value ?? part.min }]
    case 'choice':
      return [{ command: part.command, value: part.current ?? part.options[0]?.value }]
  }
}

async function unitAllowed(unit: TileRowUnit, may: MayRun): Promise<boolean> {
  const answers = await Promise.all(
    unit.parts.flatMap(judgedOf).map((j) => may(j.command, j.value)),
  )
  return answers.every(Boolean)
}

async function rowOf(
  units: readonly TileRowUnit[] | undefined,
  may: MayRun,
): Promise<readonly TileRowUnit[] | undefined> {
  if (units === undefined) return undefined
  const kept = await Promise.all(units.map((u) => unitAllowed(u, may)))
  return units.filter((_, i) => kept[i] === true)
}

function lone(action: TileAction): TileAction {
  const { opposite: _opposite, ...rest } = action
  return rest
}

export async function restrictTile(tile: DeviceTile, may: MayRun): Promise<TileVerdict> {
  const lead = tile.primary
  if (lead !== null && !lead.local && !(await may({ via: 'run', action: lead.id }, undefined))) {
    return { kind: 'gated' }
  }
  const { pair, rowActions, ...rest } = tile
  let next: DeviceTile = rest
  if (pair !== undefined) {
    const allowed = await Promise.all(pair.map((a) => may({ via: 'run', action: a.id }, undefined)))
    const left = pair.filter((_, i) => allowed[i] === true)
    if (left.length === 0) return { kind: 'gated' }
    if (left.length === 1) {
      const [only] = left
      next = { ...rest, primary: only === undefined ? null : lone(only) }
    } else {
      next = { ...rest, pair: left }
    }
  }
  const row = await rowOf(rowActions, may)
  if (row !== undefined && row.length > 0) next = { ...next, rowActions: row }
  return { kind: 'drawn', tile: next }
}

/** The value a secondary control is judged with: the one it holds, else one it takes. */
function judgedValueOf(s: TileSecondary): number | string | undefined {
  switch (s.type) {
    case 'level':
    case 'speed':
    case 'position':
      return s.value ?? 0
    case 'setpoint':
      return s.value ?? s.min
    case 'modes':
      return s.current ?? s.options[0]?.value
  }
}

/**
 * The tile without the secondary controls the caller may not run. Applied when the caller sent their
 * own choice (planning#1543): what they picked must not draw a control `run` would refuse.
 */
export async function restrictSecondary(tile: DeviceTile, may: MayRun): Promise<DeviceTile> {
  const allowed = await Promise.all(
    tile.secondary.map((s) =>
      may({ via: 'run', action: TILE_SECONDARY_VALUE_ACTION[s.type] }, judgedValueOf(s)),
    ),
  )
  return allowed.every(Boolean)
    ? tile
    : { ...tile, secondary: tile.secondary.filter((_, i) => allowed[i] === true) }
}

/** What a caller may run of a fan's oscillation: the per-axis method, and the single flag. */
export interface OscillationAccess {
  readonly axes: boolean
  readonly single: boolean
}

const OSCILLATION_SINGLE_ID = 'fan.oscillating'

/**
 * A detail without what the caller may not run of the oscillation (planning#1407): no axes = no
 * `detail.oscillation` and none of the per-axis mirror; no single flag = no `fan.oscillating`
 * control. With the axes denied and the flag allowed, the design falls back to the one toggle.
 */
export function restrictOscillation(detail: DeviceDetail, access: OscillationAccess): DeviceDetail {
  if (access.axes && access.single) return detail
  const hasAxes = detail.oscillation !== undefined
  const { oscillation: axes, ...rest } = detail
  const rows = access.single
    ? detail.rows
    : detail.rows.map((row) => ({
        ...row,
        controls: row.controls.filter((c) => c.kind !== 'toggle' || c.id !== OSCILLATION_SINGLE_ID),
      }))
  const { oscillation: mirror, ...tileRest } = detail.tile
  let tile: DeviceTile = detail.tile
  if (mirror !== undefined) {
    if (hasAxes && !access.axes)
      tile = access.single ? { ...tileRest, oscillation: { on: mirror.on } } : tileRest
    else if (!hasAxes && !access.single) tile = tileRest
  }
  return {
    ...rest,
    rows,
    tile,
    ...(access.axes && axes !== undefined ? { oscillation: axes } : {}),
  }
}
