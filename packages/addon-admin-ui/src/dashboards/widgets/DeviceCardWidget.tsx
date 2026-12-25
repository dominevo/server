/** The large card of a device, as its page draws it. The hub gives what is on it to admins only. */
import type { DeviceTile } from '@dominevo/types'
import {
  ConnectedDeviceCard,
  ConnectedSensorCard,
  DeviceCardFrameProvider,
  useConnectedCardKind,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/auth-context'
import { MissingTile, TileOfDevice, Waiting } from './TileCard'
import { type CoreWidgetProps, textSetting } from './widget-props'

interface CardProps {
  readonly deviceId: number
  readonly name: string
}

function Card({ deviceId, name }: CardProps): ReactNode {
  const { t } = useTranslation()
  const kind = useConnectedCardKind(deviceId)
  if (kind === 'pending') return <Waiting />
  const card = { deviceId, orientation: 'vertical', showName: false } as const
  if (kind !== null) return <ConnectedDeviceCard kind={kind} {...card} />
  // A device without a scene of its own can still be one or more readings.
  const none = <MissingTile name={name} line={t('dashboards.card.none')} />
  return <ConnectedSensorCard {...card} placeholder={<Waiting />} fallback={none} />
}

interface NamedCardProps extends CardProps {
  readonly nameHidden: boolean
}

function NamedCard({ deviceId, name, nameHidden }: NamedCardProps): ReactNode {
  return (
    <section aria-label={name} className="flex h-full flex-col bg-surface p-3">
      {!nameHidden && (
        <h3 className="truncate pb-2 text-base font-semibold text-foreground">{name}</h3>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Its history opens from the whole widget, when that is what a press was chosen to do. */}
        <DeviceCardFrameProvider frame="bare" fill historyView={false}>
          <Card deviceId={deviceId} name={name} />
        </DeviceCardFrameProvider>
      </div>
    </section>
  )
}

export function DeviceCardWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const isAdmin = useAuth().user?.isAdmin === true
  const title = textSetting(widget, 'title')
  const draw = (tile: DeviceTile, deviceId: number): ReactNode => {
    const name = title ?? tile.name
    if (!isAdmin) return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
    return (
      <NamedCard deviceId={deviceId} name={name} nameHidden={widget.look?.title === 'hidden'} />
    )
  }
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {draw}
    </TileOfDevice>
  )
}
