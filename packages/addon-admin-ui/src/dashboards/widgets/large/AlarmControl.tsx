/** Every mode of an alarm side by side: the one it is in is lit, the ones it refuses now are faded. */
import { AlarmPanelStatusSchema, type DeviceTile, type TileRowAction } from '@dominevo/types'
import { alarmModeLabel, cn, Skeleton, useTrpcClient, useUiText } from '@dominevo/ui-library'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeviceStatus } from '../../data/use-device-status'
import { MODES, type Mode, modesOf, OFF, ownAction } from '../../model/alarm-modes'
import { drawnDevice } from '../../model/containers'
import { useIcon } from '../TileFrame'
import { NotReadLink } from '../TileLink'
import type { TileCommands } from '../use-tile-commands'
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
  /** Two beside each other in two cells: the longest word has a shorter one. */
  readonly narrow: boolean
}

function ModePad({ mode, tile, current, action, commands, narrow }: ModePadProps): ReactNode {
  const { t } = useTranslation()
  const words = useUiText()
  const icon = useIcon(ICONS.get(MODES[mode].state))
  return (
    <Pad
      icon={icon}
      label={
        mode === OFF
          ? words('uiLibrary.deviceCard.alarm.disarmed', 'Disarmed')
          : narrow && mode === 'custom_bypass'
            ? t('dashboards.style.customMode')
            : alarmModeLabel(mode, words)
      }
      words="under"
      pressed={current}
      fill={current === true ? (litFill(tile) ?? 'bg-neutral-fill text-neutral-on') : undefined}
      // The word of a mode is never cut: it has the whole width of its pad.
      className="min-w-0 flex-1 px-0"
      disabled={current === true || action === null || commands.blocked}
      onPress={() => action !== null && askAction(commands, tile, action)}
    />
  )
}

/** Without one, all the modes are in one row whatever their number. */
export type AlarmGrid = 'row' | 'narrow' | 'wide'

/** Beside each other in four cells: more of them take two rows of three. */
const MOST_IN_ROW = 4

function columnsOf(grid: AlarmGrid | undefined, count: number): string {
  if (grid === 'narrow') return 'grid auto-rows-fr grid-cols-2'
  return grid === 'wide' && count > MOST_IN_ROW ? 'grid auto-rows-fr grid-cols-3' : 'flex'
}

export interface AlarmControlProps extends LargeProps {
  readonly grid?: AlarmGrid
}

export function AlarmControl({ tile, deviceId, commands, grid }: AlarmControlProps): ReactNode {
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
      <div className={cn('min-h-0 flex-1 gap-1.5', columnsOf(grid, shown.length))}>
        {shown.map((mode) => (
          <ModePad
            key={mode}
            mode={mode}
            tile={tile}
            current={known ? mode === current : undefined}
            action={actionFor(mode, tile, detail)}
            commands={commands}
            narrow={grid === 'narrow'}
          />
        ))}
        {/* With a style each target is as large as the others. */}
        {grid !== undefined && read.status === 'failed' && (
          <Pad
            icon={RefreshCw}
            label={t('dashboards.retry')}
            words="under"
            className="min-w-0 flex-1"
            disabled={false}
            onPress={read.retry}
          />
        )}
        {/* The modes that are not known yet. */}
        {read.status === 'pending' && <Skeleton className="h-full min-w-0 flex-1 rounded-xl" />}
      </div>
      {(read.status === 'denied' || read.status === 'failed') && (
        <p className="truncate text-xs text-foreground-muted">
          {read.status === 'failed' ? (
            grid === undefined ? (
              <NotReadLink onPress={read.retry} />
            ) : (
              t('dashboards.tile.notRead')
            )
          ) : (
            t('dashboards.tile.unavailable')
          )}
        </p>
      )}
    </div>
  )
}
