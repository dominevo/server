/** The large card of a device, as its page draws it. The hub gives what is on it to admins only. */
import type { DeviceTile } from '@dominevo/types'
import {
  ConnectedDeviceCard,
  ConnectedSensorCard,
  DeviceCardFrameProvider,
  useConnectedCard,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/auth-context'
import { MissingTile, NotReadLink, TileOfDevice, Waiting } from './TileCard'
import { type CoreWidgetProps, textSetting } from './widget-props'

interface LineProps {
  readonly children: ReactNode
}

/** In the place of the card, under the name the widget already says. */
function Line({ children }: LineProps): ReactNode {
  return <p className="text-sm text-foreground-muted">{children}</p>
}

interface CardProps {
  readonly deviceId: number
}

function Card({ deviceId }: CardProps): ReactNode {
  const { t } = useTranslation()
  const read = useConnectedCard(deviceId)
  const notRead = (retry: () => void): ReactNode => (
    <Line>
      <NotReadLink onPress={retry} />
    </Line>
  )
  if (read.status === 'pending') return <Waiting />
  if (read.status === 'failed') return notRead(read.retry)
  const { kind } = read
  const card = { deviceId, orientation: 'vertical', showName: false } as const
  if (kind !== null) return <ConnectedDeviceCard kind={kind} {...card} />
  // A device without a scene of its own can still be one or more readings.
  return (
    <ConnectedSensorCard
      {...card}
      placeholder={<Waiting />}
      failed={notRead}
      fallback={<Line>{t('dashboards.card.none')}</Line>}
    />
  )
}

interface NamedCardProps extends CardProps {
  readonly name: string
  readonly nameHidden: boolean
}

function NamedCard({ deviceId, name, nameHidden }: NamedCardProps): ReactNode {
  return (
    <section aria-label={name} className="flex h-full flex-col bg-surface px-3 pt-3 pb-2">
      {!nameHidden && (
        <h3 className="truncate pb-1 text-base font-semibold text-foreground">{name}</h3>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Its history opens from the whole widget, when that is what a press was chosen to do. */}
        <DeviceCardFrameProvider frame="bare" fill historyView={false}>
          <Card deviceId={deviceId} />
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
