/** What a widget of a room draws while there is no room to draw. */
import type { DashboardWidget } from '@dominevo/types/client'
import { ArrowUpCircle, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useFollowed } from '../../data/followed'
import { usePageTilesContext } from '../../data/page-tiles'
import { type Room, roomIdOf } from '../../data/rooms'
import { MissingTile, NotReadLink, Waiting } from '../TileCard'
import { textSetting } from '../widget-props'
import { type RoomDevice, roomDevicesOf } from './room-tiles'

export interface ReadRoom {
  readonly room: Room
  readonly devices: readonly RoomDevice[]
  /** So many devices could not be read. */
  readonly unread: number
}

export interface OfRoomProps {
  readonly widget: DashboardWidget
  readonly children: (read: ReadRoom) => ReactNode
}

export function OfRoom({ widget, children }: OfRoomProps): ReactNode {
  const { t } = useTranslation()
  const { rooms } = useFollowed()
  const { tileOf, reload } = usePageTilesContext()
  const read = rooms.readOf(roomIdOf(widget) ?? '')
  const title = textSetting(widget, 'title')
  const ownName = title ?? t(`dashboards.widget.${widget.widgetId}`)
  const notRead = (name: string, retry: () => void): ReactNode => (
    <MissingTile icon={RefreshCw} name={name} line={<NotReadLink onPress={retry} />} />
  )
  switch (read.status) {
    case 'pending':
      return <Waiting label={t('dashboards.room.loading')} />
    case 'failed':
      return notRead(ownName, rooms.reload)
    case 'needs-update':
      return (
        <MissingTile
          icon={ArrowUpCircle}
          name={ownName}
          line={t('dashboards.auto.hubNeedsUpdate')}
        />
      )
    // Removed, empty or not for this person: the hub does not say which, and neither does this.
    case 'nothing':
      return <MissingTile name={ownName} line={t('dashboards.room.nothing')} />
    case 'ok': {
      const { room } = read
      const found = roomDevicesOf(room.deviceIds, tileOf)
      if (found.status === 'pending') return <Waiting label={t('dashboards.room.loading')} />
      if (found.status === 'failed') return notRead(title ?? room.name, reload)
      return children({ room, devices: found.devices, unread: found.unread })
    }
  }
}
