/** The battery of a device: how full it is, and whether it is charging. */
import { type BatteryStatus, BatteryStatusSchema, batteryTone } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import {
  BATTERY_BADGE_LOW_KEY,
  BATTERY_BADGE_NORMAL_KEY,
  binaryBatteryIsLow,
  Progress,
  type ProgressTone,
  Skeleton,
  useTrpcClient,
} from '@dominevo/ui-library'
import { BatteryWarning, CircleHelp, CloudOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeviceStatus } from '../data/use-device-status'
import type { WidgetRead } from '../data/widget-read'
import type { GridSize } from '../model/layout'
import { BigValue } from './large/BigValue'
import { MissingTile, NotReadLink, TileOfDevice, UNKNOWN_ICON } from './TileCard'
import { IconTile, TileFrame, TONE_FILL, useIcon } from './TileFrame'
import { withUnit } from './tenths'
import { fieldIcon, fieldWord, valueWord } from './vocab-words'
import { type SizedWidgetProps, textSetting } from './widget-props'

const CAP = 'battery'
/** The value stands beside the name from this width, or in one row. */
const BESIDE_NAME = 4

/** What the cell is doing, in a word of the vocabulary; null when there is nothing to say of it. */
function chargeOf({ charging, chargeState }: BatteryStatus): 'charging' | 'full' | null {
  if (chargeState === 'full' || chargeState === 'charging') return chargeState
  // On the mains and stopped: the cell said so itself.
  if (chargeState === 'idle') return null
  return charging === 'dc' || charging === 'solar' ? 'charging' : null
}

const BAR_TONES: Readonly<Record<ReturnType<typeof batteryTone>, ProgressTone>> = {
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  primary: 'primary',
  heat: 'primary',
  info: 'primary',
  muted: 'primary',
}

/** "12%"; a source that only says low or normal has no number. */
function useLevelText(): (status: BatteryStatus | null) => string {
  const { t, i18n } = useTranslation()
  return (status) => {
    const level = status?.level ?? null
    if (level === null || status?.binary !== true) return withUnit(level, '%', i18n.language)
    return t(binaryBatteryIsLow(level) ? BATTERY_BADGE_LOW_KEY : BATTERY_BADGE_NORMAL_KEY)
  }
}

interface BatteryTileProps {
  readonly status: WidgetRead<BatteryStatus | null>
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

function BatteryTile({ status, name, look, size }: BatteryTileProps): ReactNode {
  const { t, i18n } = useTranslation()
  const levelText = useLevelText()
  const read = status.status === 'ok' ? status.data : null
  const charge = read ? chargeOf(read) : null
  const icon = useIcon(look?.icon, fieldIcon(CAP, charge === 'charging' ? 'chargeState' : 'level'))
  if (status.status === 'denied') {
    return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
  }
  if (status.status === 'failed') {
    return (
      <MissingTile
        icon={BatteryWarning}
        name={name}
        line={<NotReadLink onPress={status.retry} />}
      />
    )
  }
  const level = read?.level ?? null
  const isPending = status.status === 'pending'
  const isUnknown = !isPending && level === null
  const tone = batteryTone(level)
  const word =
    (charge && valueWord(CAP, 'chargeState', charge, i18n.language)) ??
    fieldWord(CAP, 'level', i18n.language)
  const beside = size.w >= BESIDE_NAME
  const oneRow = size.h === 1
  const value = levelText(read)
  const fill = tone === 'success' && look?.accent ? look.accent : tone
  const known = isUnknown ? t('dashboards.tile.unknown') : word
  return (
    <TileFrame
      look={isUnknown ? 'unknown' : 'plain'}
      icon={
        <IconTile
          icon={isUnknown ? CircleHelp : icon}
          className={isUnknown ? UNKNOWN_ICON : TONE_FILL[fill]}
        />
      }
      name={name}
      nameHidden={look?.title === 'hidden'}
      line={oneRow && !beside && !isPending && !isUnknown ? `${value} · ${known}` : known}
      trailing={beside && !isPending && <BigValue>{value}</BigValue>}
    >
      {isPending && (
        <div className="absolute inset-x-3 bottom-3">
          <Skeleton className="h-2 w-full" />
        </div>
      )}
      {!isPending && !beside && !oneRow && (
        <BigValue className="absolute inset-x-3 top-14">{value}</BigValue>
      )}
      {level !== null && read?.binary !== true && (
        // The value is said above.
        <div aria-hidden className="absolute inset-x-3 bottom-3">
          <Progress value={level} tone={BAR_TONES[tone]} />
        </div>
      )}
    </TileFrame>
  )
}

interface BatteryOfProps extends Omit<BatteryTileProps, 'status'> {
  readonly deviceId: number
}

function BatteryOf({ deviceId, ...props }: BatteryOfProps): ReactNode {
  const client = useTrpcClient()
  const status = useDeviceStatus({
    cap: CAP,
    deviceId,
    read: (input) => client.battery.getStatus.query(input),
    schema: BatteryStatusSchema,
  })
  return <BatteryTile status={status} {...props} />
}

export function BatteryWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const { t } = useTranslation()
  const title = textSetting(widget, 'title')
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {(tile, deviceId) => {
        const name = title ?? tile.name
        if (tile.state === 'offline') {
          const line = t('dashboards.tile.offline')
          return <MissingTile look="offline" icon={CloudOff} name={name} line={line} />
        }
        return <BatteryOf deviceId={deviceId} name={name} look={widget.look} size={size} />
      }}
    </TileOfDevice>
  )
}
