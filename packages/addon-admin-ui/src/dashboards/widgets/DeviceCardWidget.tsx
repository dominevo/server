/**
 * The large card of a device, as its page draws it. The hub gives what is on it to administrators
 * only: everyone else sees the detail the hub draws for them.
 */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import {
  ConnectedDeviceCard,
  ConnectedSensorCard,
  DeviceCardFrameProvider,
  useConnectedCard,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/auth-context'
import { DeviceDetailView } from '../detail/DeviceDetailView'
import { NotReadLink, TileOfDevice, Waiting } from './TileCard'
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
  /** It cannot be reached: what the card shows is what it last said. */
  readonly away: boolean
}

function NamedCard({ deviceId, name, nameHidden, away }: NamedCardProps): ReactNode {
  const { t } = useTranslation()
  return (
    <section aria-label={name} className="flex h-full flex-col bg-surface px-3 pt-3 pb-2">
      {!nameHidden && (
        <h3 className="truncate pb-1 text-base font-semibold text-foreground">{name}</h3>
      )}
      {away && (
        <p role="status" className="pb-1 text-sm text-foreground-muted">
          {t('dashboards.card.away')}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Its history is in what a press on the whole widget opens. */}
        <DeviceCardFrameProvider frame="bare" fill historyView={false}>
          <Card deviceId={deviceId} />
        </DeviceCardFrameProvider>
      </div>
    </section>
  )
}

export interface WholeCardProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly title: string | undefined
  readonly look: DashboardWidgetLook | undefined
}

/**
 * All there is of a device this person may see. An administrator has the card of its page: the
 * "Complete" style draws them its own form instead, but for a device that is only a picture.
 */
export function WholeCard({ deviceId, tile, title, look }: WholeCardProps) {
  const { user } = useAuth()
  const name = title ?? tile.name
  const nameHidden = look?.title === 'hidden'
  if (user?.isAdmin === true) {
    return (
      <NamedCard
        deviceId={deviceId}
        name={name}
        nameHidden={nameHidden}
        away={tile.state === 'offline'}
      />
    )
  }
  return (
    <section aria-label={name} className="h-full overflow-y-auto bg-surface p-3">
      <DeviceDetailView
        callerId={user?.id ?? ''}
        deviceId={deviceId}
        title={title}
        nameHidden={nameHidden}
      />
    </section>
  )
}

/** The widget from before there were styles: it stays as it was. */
export function DeviceCardWidget({ widget }: CoreWidgetProps): ReactNode {
  const title = textSetting(widget, 'title')
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {(tile, deviceId) => (
        <WholeCard deviceId={deviceId} tile={tile} title={title} look={widget.look} />
      )}
    </TileOfDevice>
  )
}
