/** Every mode of an alarm side by side: the one it is in is lit, the ones it refuses now are faded. */
import {
  type AlarmArmMode,
  type AlarmPanelStatus,
  AlarmPanelStatusSchema,
  type DeviceTile,
  type TileActionId,
  type TileRowAction,
} from '@dominevo/types'
import { alarmModeLabel, Skeleton, useTrpcClient, useUiText } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeviceStatus } from '../../data/use-device-status'
import { drawnDevice } from '../../detail/use-device-detail'
import { useIcon } from '../TileFrame'
import { NotReadLink } from '../TileLink'
import type { TileCommands } from '../use-tile-commands'
import type { LargeProps } from './BarControls'
import { commandIcons } from './command-icons'
import { pressesOf } from './large-form'
import { askAction, litFill, Pad } from './Pad'
import { type DetailControls, useLargeDetail } from './use-large-detail'

const OFF = 'disarmed'
type Mode = AlarmArmMode | typeof OFF

interface ModeFacts {
  /** The state a panel is in while it is in the mode. */
  readonly state: AlarmPanelStatus['state']
  /** The actions of the tile that bring it there. */
  readonly actions: readonly TileActionId[]
}

const MODES: Readonly<Record<Mode, ModeFacts>> = {
  [OFF]: { state: 'disarmed', actions: ['disarm', 'cancel'] },
  home: { state: 'armed_home', actions: ['armHome'] },
  night: { state: 'armed_night', actions: ['armNight'] },
  away: { state: 'armed_away', actions: ['armAway'] },
  vacation: { state: 'armed_vacation', actions: [] },
  custom_bypass: { state: 'armed_custom_bypass', actions: [] },
}
const ICONS = commandIcons('state', ['alarm-panel'])
const ORDER: readonly Mode[] = [OFF, 'home', 'night', 'away', 'vacation', 'custom_bypass']

/**
 * The mode the panel says it is in, or is on its way to; `null` when it says none. Never read from
 * the tile: that one has no word for the last two, and calls them "away".
 */
const currentOf = ({ state, targetMode }: AlarmPanelStatus): Mode | null =>
  ORDER.find((mode) => MODES[mode].state === state) ?? targetMode ?? null

/** What the tile itself offers to bring the panel to a mode. */
function ownAction(mode: Mode, tile: DeviceTile): TileRowAction | null {
  const own = pressesOf(tile).find(
    (part) =>
      part.type === 'action' &&
      part.command.via === 'run' &&
      MODES[mode].actions.some((one) => part.command.via === 'run' && one === part.command.action),
  )
  return own?.type === 'action' ? own : null
}

/** The two modes no tile has an action for are commands of the detail. */
function actionFor(mode: Mode, tile: DeviceTile, detail: DetailControls): TileRowAction | null {
  const own = ownAction(mode, tile)
  if (own) return own
  const found =
    MODES[mode].actions.length === 0 ? detail.find('action', `alarm.arm.${mode}`) : undefined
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
  /** Undefined while nobody knows the mode. */
  readonly current: boolean | undefined
  readonly action: TileRowAction | null
  readonly commands: TileCommands
}

function ModePad({ mode, tile, current, action, commands }: ModePadProps): ReactNode {
  const words = useUiText()
  const icon = useIcon(ICONS.get(MODES[mode].state))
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
      fill={current === true ? (litFill(tile) ?? 'bg-neutral-fill text-neutral-on') : undefined}
      className="min-w-0 flex-1"
      disabled={current === true || action === null || commands.blocked}
      onPress={() => action !== null && askAction(commands, tile, action)}
    />
  )
}

export function AlarmControl({ tile, deviceId, commands }: LargeProps): ReactNode {
  const { t } = useTranslation()
  const client = useTrpcClient()
  const detail = useLargeDetail(tile, deviceId)
  const read = useDeviceStatus({
    cap: 'alarm-panel',
    deviceId: drawnDevice(tile, tile.authority),
    read: (input) => client.alarmPanel.getStatus.query(input),
    schema: AlarmPanelStatusSchema,
  })
  const status = read.status === 'ok' ? read.data : null
  const said = status ? currentOf(status) : null
  // The tile never offers to go where the panel is: what was read is behind it, and the way out stays.
  const behind = said !== null && ownAction(said, tile) !== null
  const current = behind ? null : said
  // The tile names only the modes it can go to now: all of them are in what the panel reported.
  const has = (mode: Mode): boolean =>
    mode === OFF ||
    mode === current ||
    status?.availableModes.some((one) => one === mode) === true ||
    actionFor(mode, tile, detail) !== null
  return (
    <div className="flex h-full flex-col gap-1.5" aria-busy={read.status === 'pending'}>
      <div className="flex min-h-0 flex-1 gap-1.5">
        {ORDER.filter(has).map((mode) => (
          <ModePad
            key={mode}
            mode={mode}
            tile={tile}
            current={status && !behind ? mode === current : undefined}
            action={actionFor(mode, tile, detail)}
            commands={commands}
          />
        ))}
        {/* The modes that are not known yet. */}
        {read.status === 'pending' && <Skeleton className="h-full min-w-0 flex-1 rounded-xl" />}
      </div>
      {(read.status === 'denied' || read.status === 'failed') && (
        <p className="truncate text-xs text-foreground-muted">
          {read.status === 'failed' ? (
            <NotReadLink onPress={read.retry} />
          ) : (
            t('dashboards.tile.unavailable')
          )}
        </p>
      )}
    </div>
  )
}
