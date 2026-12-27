/** The two questions of the catalogue: which device a widget is for, and which room to copy. */
import { DeviceType, type TileLocation, type TileSections } from '@dominevo/types'
import {
  Button,
  DeviceValuePicker,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Skeleton,
  useDeviceManagerListAll,
} from '@dominevo/ui-library'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useRooms } from '../data/rooms'
import { ReadFailed } from '../view/states'
import { IconTile, useIcon } from '../widgets/TileFrame'
import type { CoreOffer, WidgetOffer } from './offers'

interface PickDialogProps {
  readonly title: string
  readonly onClose: () => void
  readonly children: ReactNode
}

function PickDialog({ title, onClose, children }: PickDialogProps): ReactNode {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="md" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>{children}</DialogBody>
      </DialogContent>
    </Dialog>
  )
}

export interface DevicePickDialogProps {
  readonly offer: WidgetOffer
  readonly onPick: (deviceId: number, type?: string) => void
  readonly onClose: () => void
}

const NO_LIMITS: Pick<CoreOffer, 'excludeTypes' | 'requires'> = {}

/** The hub offers the devices the person may see, and no other. */
export function DevicePickDialog({ offer, onPick, onClose }: DevicePickDialogProps): ReactNode {
  const { t } = useTranslation()
  const { deviceTypes } = offer
  const { excludeTypes, requires } = offer.source === 'core' ? offer : NO_LIMITS
  const devices = useDeviceManagerListAll({ projection: 'slim' }).data
  const typeOf = (id: number) => devices?.find((one) => one.id === id)?.type
  const camerasOnly = deviceTypes?.every((type) => type === DeviceType.Camera) === true
  const kind = offer.source === 'core' ? offer.id : camerasOnly ? 'camera' : 'device-tile'
  return (
    <PickDialog title={t(`dashboards.edit.offer.${kind}.pick`)} onClose={onClose}>
      <DeviceValuePicker
        pick="device"
        variant="embedded"
        value={null}
        onChange={(picked) => picked !== null && onPick(picked.deviceId, typeOf(picked.deviceId))}
        recentKey={`dashboard-${offer.id}`}
        {...(camerasOnly && { noun: 'camera' as const })}
        {...(deviceTypes && { fixedTypes: deviceTypes })}
        {...(excludeTypes && { excludeTypes })}
        {...(requires && { requires })}
      />
    </PickDialog>
  )
}

interface RoomRowProps {
  readonly room: TileLocation
  readonly onPick: () => void
}

function RoomRow({ room, onPick }: RoomRowProps): ReactNode {
  const { t } = useTranslation()
  const icon = useIcon(room.icon)
  return (
    <li className="border-b border-border last:border-b-0">
      <Button
        type="button"
        variant="unstyled"
        onClick={onPick}
        className="flex w-full cursor-pointer items-center gap-3 rounded-lg py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <IconTile icon={icon} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-foreground">{room.name}</span>
          <span className="mt-0.5 block text-xs text-foreground-muted">
            {t('dashboards.edit.room.devices', { count: room.deviceIds.length })}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-foreground-subtle" aria-hidden />
      </Button>
    </li>
  )
}

export interface RoomPickDialogProps {
  readonly title: string
  readonly callerId: string
  readonly onPick: (room: TileLocation, sections: TileSections) => void
  readonly onClose: () => void
}

export function RoomPickDialog({
  title,
  callerId,
  onPick,
  onClose,
}: RoomPickDialogProps): ReactNode {
  const { t } = useTranslation()
  const { data, isError, error, refetch } = useRooms(callerId)
  const rooms = data?.locations.filter(({ deviceIds }) => deviceIds.length > 0)
  return (
    <PickDialog title={title} onClose={onClose}>
      {data && rooms?.length === 0 && (
        <p className="py-3 text-sm text-foreground-muted">{t('dashboards.edit.room.none')}</p>
      )}
      {data && rooms && (
        <ul>
          {rooms.map((room) => (
            <RoomRow key={room.id} room={room} onPick={() => onPick(room, data)} />
          ))}
        </ul>
      )}
      {!data && !isError && <Skeleton className="h-14 w-full" />}
      {!data && isError && <ReadFailed error={error} onRetry={() => void refetch()} />}
    </PickDialog>
  )
}
