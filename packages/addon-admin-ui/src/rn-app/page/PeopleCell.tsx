/** Who is at home: the household is read as the web's people widget reads it. */
import type { ReactElement } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { usePeopleRead } from '../../dashboards/data/people'
import { peopleDrawn } from '../map/people'
import { PERSON } from '../native-host'
import { PeopleTile } from '../tiles/PeopleTile'
import { useWords } from '../words'
import { NoteView } from './NoteView'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'

export function PeopleCell(props: PageCellProps): ReactElement {
  const { widget, w, h, devices, stale, onOpen, onReload } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const household = usePeopleRead(PERSON, [widget])
  const tileOf = (id: number): TileRead =>
    devices.find((one) => one.deviceId === id)?.read ?? { status: 'pending' }
  const drawn = peopleDrawn(
    { widget, size: { w, h }, text, language, stale: stale || household.stale },
    household.readOf(widget),
    tileOf,
  )
  if (drawn.kind === 'drawn') {
    const retry = drawn.retry === 'people' ? household.reload : drawn.retry && onReload
    return <NoteView drawn={drawn.drawn} onPress={retry ?? pageTapOf(props)} />
  }
  const page = pageTapOf(props)
  return (
    <PeopleTile
      data={drawn.data}
      onPress={(deviceId) => (page ? page() : onOpen(deviceId))}
      onLongPress={onOpen}
      openLabel={text('dashboardsApp.sheet.open')}
    />
  )
}
