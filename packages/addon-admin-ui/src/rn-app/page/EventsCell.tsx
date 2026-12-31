/** A widget of the last events: it reads them itself, only for the cameras the person may see. */
import { type ReactElement, useCallback } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { useSightings } from '../../dashboards/data/use-sightings'
import { camerasOf } from '../../dashboards/model/sightings'
import { useMinute } from '../../dashboards/widgets/use-minute'
import { eventsDrawn } from '../map/events'
import { EventsTile } from '../tiles/EventsTile'
import { useOpenCamera } from '../use-open-camera'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { TileView } from './TileView'

export function EventsCell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, stale, tapTitle, onPage } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const openCamera = useOpenCamera()
  const now = useMinute()
  const tileOf = useCallback(
    (id: number): TileRead =>
      devices.find((one) => one.deviceId === id)?.read ?? { status: 'pending' },
    [devices],
  )
  const cameras = camerasOf(widget.devices, tileOf)
  const seen = useSightings(cameras.status === 'ok' ? [...cameras.names.keys()] : [])
  const drawn = eventsDrawn(
    { widget, size: { w, h }, text, language, stale },
    { cameras, seen, now },
  )
  const tap = widget.tap?.kind === 'page' ? widget.tap.pageId : undefined
  const page = tap === undefined || tapTitle === undefined ? undefined : () => onPage(tap)
  const press = drawn.retry ?? page
  if (drawn.kind === 'card') {
    return <EventsTile data={drawn.data} onPress={press} onCamera={openCamera} />
  }
  return <TileView drawn={drawn.drawn} handlers={{ onPress: press }} />
}
