/** Every mode of an alarm side by side: the one it is in is lit, the ones it refuses now are faded. */
import {
  type AlarmArmMode,
  AlarmPanelStatusSchema,
  type DeviceTile,
  type TileActionId,
  type TileRowAction,
} from '@dominevo/types'
import { alarmModeLabel, useUiText } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useIcon } from '../TileFrame'
import type { TileCommands } from '../use-tile-commands'
import type { LargeProps } from './BarControls'
import { actionsOf, secondaryOf } from './large-form'
import { askAction, litFill, Pad } from './Pad'
import { type DetailControls, useLargeDetail } from './use-large-detail'
import { useSlice } from './use-slice'

const OFF = 'disarmed'
type Mode = AlarmArmMode | typeof OFF

/** The action of the tile that puts the alarm in a mode, and the icon the mode is known by. */
const MODES: Readonly<
  Record<Mode, { readonly actions: readonly TileActionId[]; readonly icon: string }>
> = {
  [OFF]: { actions: ['disarm', 'cancel'], icon: 'shield-off' },
  home: { actions: ['armHome'], icon: 'house' },
  night: { actions: ['armNight'], icon: 'moon' },
  away: { actions: ['armAway'], icon: 'shield' },
  vacation: { actions: [], icon: 'plane' },
  custom_bypass: { actions: [], icon: 'shield-check' },
}
const ORDER: readonly Mode[] = [OFF, 'home', 'night', 'away', 'vacation', 'custom_bypass']

/** The two modes no tile has an action for are commands of the detail. */
function actionFor(mode: Mode, tile: DeviceTile, detail: DetailControls): TileRowAction | null {
  const { actions } = MODES[mode]
  const own = actionsOf(tile).find(
    ({ command }) => command.via === 'run' && actions.some((one) => one === command.action),
  )
  if (own) return own
  const found = actions.length === 0 ? detail.find('action', `alarm.arm.${mode}`) : undefined
  if (!found) return null
  return {
    command: { via: 'control', control: found.id },
    label: found.label,
    icon: found.icon,
    confirm: null,
    needsInput: false,
  }
}

interface ModePadProps {
  readonly mode: Mode
  readonly tile: DeviceTile
  readonly current: boolean
  readonly action: TileRowAction | null
  readonly commands: TileCommands
}

function ModePad({ mode, tile, current, action, commands }: ModePadProps): ReactNode {
  const words = useUiText()
  const icon = useIcon(MODES[mode].icon)
  return (
    <Pad
      icon={icon}
      label={
        mode === OFF
          ? words('uiLibrary.deviceCard.alarm.disarmed', 'Disarmed')
          : alarmModeLabel(mode, words)
      }
      words="under"
      pressed={current}
      fill={current ? (litFill(tile) ?? 'bg-neutral-fill text-neutral-on') : undefined}
      className="min-w-0 flex-1"
      disabled={current || action === null || commands.blocked}
      onPress={() => action !== null && askAction(commands, tile, action)}
    />
  )
}

export function AlarmControl({ tile, deviceId, commands }: LargeProps): ReactNode {
  const detail = useLargeDetail(tile, deviceId)
  const status = useSlice(tile, 'alarm-panel', AlarmPanelStatusSchema)
  const current = secondaryOf(tile, 'modes')?.current ?? null
  // The tile names only the modes it can go to now: all of them are in what the panel reported.
  const has = (mode: Mode): boolean =>
    mode === OFF ||
    mode === current ||
    status?.availableModes.some((one) => one === mode) === true ||
    actionFor(mode, tile, detail) !== null
  return (
    <div className="flex h-full gap-1.5">
      {ORDER.filter(has).map((mode) => (
        <ModePad
          key={mode}
          mode={mode}
          tile={tile}
          current={mode === current}
          action={actionFor(mode, tile, detail)}
          commands={commands}
        />
      ))}
    </div>
  )
}
