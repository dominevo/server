/** A widget of the last events: it reads them itself, only for the cameras the person may see. */
import { type ReactElement, useCallback } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { useSightings } from '../../dashboards/data/use-sightings'
import { camerasOf } from '../../dashboards/model/sightings'
import { useDateLocale } from '../kit-parts'
import { eventsDrawn } from '../map/events'
import { EventsTile } from '../tiles/EventsTile'
import { useOpenCamera } from '../use-open-camera'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'
import { TileView } from './TileView'
import { useSeenMinute } from './use-seen-minute'

export function EventsCell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, stale, onReload } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const openCamera = useOpenCamera()
  const locale = useDateLocale()
  const now = useSeenMinute()
  const tileOf = useCallback(
    (id: number): TileRead =>
      devices.find((one) => one.deviceId === id)?.read ?? { status: 'pending' },
    [devices],
  )
  const cameras = camerasOf(widget.devices, tileOf)
  const seen = useSightings(cameras.status === 'ok' ? [...cameras.names.keys()] : [])
  const drawn = eventsDrawn(
    { widget, size: { w, h }, text, language, stale },
    { cameras, seen, locale, now, reload: onReload },
  )
  const press = drawn.retry ?? pageTapOf(props)
  if (drawn.kind === 'card') {
    return <EventsTile data={drawn.data} onPress={press} onCamera={openCamera} />
  }
  return <TileView drawn={drawn.drawn} handlers={{ onPress: press }} />
}
