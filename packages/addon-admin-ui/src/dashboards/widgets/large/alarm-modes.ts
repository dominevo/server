/** The modes of an alarm: which it has, which it is in, and what brings it to each. Pure. */
import type {
  AlarmArmMode,
  AlarmPanelStatus,
  DeviceTile,
  TileActionId,
  TileRowAction,
} from '@dominevo/types'
import { pressesOf } from '../../model/large-form'

export const OFF = 'disarmed'
export type Mode = AlarmArmMode | typeof OFF

interface ModeFacts {
  /** The state a panel is in while it is in the mode. */
  readonly state: AlarmPanelStatus['state']
  /** The actions of the tile that bring it there. */
  readonly actions: readonly TileActionId[]
}

export const MODES: Readonly<Record<Mode, ModeFacts>> = {
  [OFF]: { state: 'disarmed', actions: ['disarm', 'cancel'] },
  home: { state: 'armed_home', actions: ['armHome'] },
  night: { state: 'armed_night', actions: ['armNight'] },
  away: { state: 'armed_away', actions: ['armAway'] },
  vacation: { state: 'armed_vacation', actions: [] },
  custom_bypass: { state: 'armed_custom_bypass', actions: [] },
}
const ORDER: readonly Mode[] = [OFF, 'home', 'night', 'away', 'vacation', 'custom_bypass']

/**
 * The mode the panel says it is in, or is on its way to; `null` when it says none. Never read from
 * the tile: that one has no word for the last two, and calls them "away".
 */
export const currentOf = ({ state, targetMode }: AlarmPanelStatus): Mode | null =>
  ORDER.find((mode) => MODES[mode].state === state) ?? targetMode ?? null

/** What the tile itself offers to bring the panel to a mode. */
export function ownAction(mode: Mode, tile: DeviceTile): TileRowAction | null {
  const own = pressesOf(tile).find(
    (part) =>
      part.type === 'action' &&
      part.command.via === 'run' &&
      MODES[mode].actions.some((one) => part.command.via === 'run' && one === part.command.action),
  )
  return own?.type === 'action' ? own : null
}

export interface PanelModes {
  /** Whether what the panel said is known, and not older than what the tile offers. */
  readonly known: boolean
  /** The one it is in; `null` when it says none, or that is not known. */
  readonly current: Mode | null
  /** In the order they are drawn, with the one that turns the alarm off. */
  readonly shown: readonly Mode[]
}

/**
 * The modes of a panel. The tile names only the ones it can go to now: all of them are in what the
 * panel reported. `canArm` says which it can go to by a command the tile does not carry.
 */
export function modesOf(
  tile: DeviceTile,
  status: AlarmPanelStatus | null,
  canArm: (mode: Mode) => boolean = () => false,
): PanelModes {
  const said = status ? currentOf(status) : null
  // The tile never offers to go where the panel is: what was read is behind it, and the way out stays.
  const isBehind = said !== null && ownAction(said, tile) !== null
  const current = isBehind ? null : said
  const has = (mode: Mode): boolean =>
    mode === OFF ||
    mode === current ||
    status?.availableModes.some((one) => one === mode) === true ||
    ownAction(mode, tile) !== null ||
    canArm(mode)
  return { known: status !== null && !isBehind, current, shown: ORDER.filter(has) }
}
