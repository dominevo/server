/** The battery of a device: how full it is, and whether it is charging. */
import type { BatteryStatus } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { Progress, Skeleton } from '@dominevo/ui-library'
import { BatteryWarning, CircleHelp, CloudOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WidgetRead } from '../data/widget-read'
import type { GridSize } from '../model/layout'
import { BigValue } from './large/BigValue'
import { MissingTile, NotReadLink, TileOfDevice, UNKNOWN_ICON } from './TileCard'
import { IconTile, TileFrame, TONE_FILL } from './TileFrame'
import { useBattery, useBatteryFacts } from './use-battery'
import { type SizedWidgetProps, textSetting } from './widget-props'

/** The value stands beside the name from this width, or in one row. */
const BESIDE_NAME = 4

interface BatteryTileProps {
  readonly status: WidgetRead<BatteryStatus | null>
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

function BatteryTile({ status, name, look, size }: BatteryTileProps): ReactNode {
  const { t } = useTranslation()
  const facts = useBatteryFacts(status.status === 'ok' ? status.data : null, look)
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
  const { level, value } = facts
  const isPending = status.status === 'pending'
  const isUnknown = !isPending && level === null
  const beside = size.w >= BESIDE_NAME
  const oneRow = size.h === 1
  const known = isUnknown ? t('dashboards.tile.unknown') : (facts.charge ?? facts.word)
  return (
    <TileFrame
      look={isUnknown ? 'unknown' : 'plain'}
      icon={
        <IconTile
          icon={isUnknown ? CircleHelp : facts.icon}
          className={isUnknown ? UNKNOWN_ICON : TONE_FILL[facts.fill]}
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
      {level !== null && !facts.binary && (
        // The value is said above.
        <div aria-hidden className="absolute inset-x-3 bottom-3">
          <Progress value={level} tone={facts.barTone} />
        </div>
      )}
    </TileFrame>
  )
}

interface BatteryOfProps extends Omit<BatteryTileProps, 'status'> {
  readonly deviceId: number
}

function BatteryOf({ deviceId, ...props }: BatteryOfProps): ReactNode {
  return <BatteryTile status={useBattery(deviceId)} {...props} />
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
