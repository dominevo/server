/** Every mode of an alarm side by side: the one it is in is lit, the ones it refuses now are faded. */
import { AlarmPanelStatusSchema, type DeviceTile, type TileRowAction } from '@dominevo/types'
import { alarmModeLabel, Skeleton, useTrpcClient, useUiText } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeviceStatus } from '../../data/use-device-status'
import { drawnDevice } from '../../detail/use-device-detail'
import { useIcon } from '../TileFrame'
import { NotReadLink } from '../TileLink'
import type { TileCommands } from '../use-tile-commands'
import { MODES, type Mode, modesOf, OFF, ownAction } from './alarm-modes'
import type { LargeProps } from './BarControls'
import { commandIcons } from './command-icons'
import { askAction, litFill, Pad } from './Pad'
import { type DetailControls, useLargeDetail } from './use-large-detail'

const ICONS = commandIcons('state', ['alarm-panel'])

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
  const { known, current, shown } = modesOf(
    tile,
    status,
    (mode) => actionFor(mode, tile, detail) !== null,
  )
  return (
    <div className="flex h-full flex-col gap-1.5" aria-busy={read.status === 'pending'}>
      <div className="flex min-h-0 flex-1 gap-1.5">
        {shown.map((mode) => (
          <ModePad
            key={mode}
            mode={mode}
            tile={tile}
            current={known ? mode === current : undefined}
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
