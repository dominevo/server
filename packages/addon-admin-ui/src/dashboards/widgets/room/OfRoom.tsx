/** What a widget of a room draws while there is no room to draw. */
import type { DashboardWidget } from '@dominevo/types/client'
import { ArrowUpCircle, type LucideIcon, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useFollowed } from '../../data/followed'
import { usePageTilesContext } from '../../data/page-tiles'
import { type Room, roomIdOf } from '../../data/rooms'
import type { GridSize } from '../../model/layout'
import { type RoomDevice, roomDevicesOf } from '../../model/room-tiles'
import { MissingForm } from '../style/MissingForm'
import { Waiting } from '../TileCard'
import { textSetting } from '../widget-props'

export interface ReadRoom {
  readonly room: Room
  readonly devices: readonly RoomDevice[]
  /** So many devices could not be read. */
  readonly unread: number
}

export interface OfRoomProps {
  readonly widget: DashboardWidget
  /** Of one with a style: it may be one cell. */
  readonly size?: GridSize
  readonly children: (read: ReadRoom) => ReactNode
}

/** Without a style no widget of a room is narrower. */
const USUAL: GridSize = { w: 4, h: 2 }

export function OfRoom({ widget, size = USUAL, children }: OfRoomProps): ReactNode {
  const { t } = useTranslation()
  const { rooms } = useFollowed()
  const { tileOf, reload } = usePageTilesContext()
  const read = rooms.readOf(roomIdOf(widget) ?? '')
  const title = textSetting(widget, 'title')
  const ownName = title ?? t(`dashboards.widget.${widget.widgetId}`)
  const notRead = (name: string, retry: () => void): ReactNode => (
    <MissingForm
      icon={RefreshCw}
      name={name}
      size={size}
      words={t('dashboards.tile.notRead')}
      onRetry={retry}
    />
  )
  // In one cell the reason is only read out.
  const missing = (words: string, icon?: LucideIcon): ReactNode => (
    <MissingForm
      {...(icon && { icon })}
      name={size.w === 1 ? `${ownName}, ${words}` : ownName}
      size={size}
      words={size.w === 1 ? t('dashboards.tile.unavailable') : words}
    />
  )
  switch (read.status) {
    case 'pending':
      return <Waiting label={t('dashboards.room.loading')} />
    case 'failed':
      return notRead(ownName, rooms.reload)
    case 'needs-update':
      return missing(t('dashboards.auto.hubNeedsUpdate'), ArrowUpCircle)
    // Removed, empty or not for this person: the hub does not say which, and neither does this.
    case 'nothing':
      return missing(t('dashboards.room.nothing'))
    case 'ok': {
      const { room } = read
      const found = roomDevicesOf(room.deviceIds, tileOf)
      if (found.status === 'pending') return <Waiting label={t('dashboards.room.loading')} />
      if (found.status === 'failed') return notRead(title ?? room.name, reload)
      return children({ room, devices: found.devices, unread: found.unread })
    }
  }
}
