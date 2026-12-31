/** The next events: read for the person, from the calendars they may read. */
import type { ReactElement } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import { useCalendars, useNextEvents } from '../../dashboards/data/use-calendars'
import { listSetting } from '../../dashboards/model/widget-name'
import { useDateLocale } from '../kit-parts'
import { agendaDrawn } from '../map/agenda'
import { AgendaTile } from '../tiles/AgendaTile'
import { useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { pageTapOf } from './page-tap'
import { TileView } from './TileView'
import { useSeenMinute } from './use-seen-minute'

export function AgendaCell(props: PageCellProps): ReactElement {
  const { widget, w, h, stale } = props
  const text = useWords()
  const { language } = useDashboardHost()
  const locale = useDateLocale()
  const now = useSeenMinute()
  const events = useNextEvents(listSetting(widget, 'calendarIds'), now)
  const calendars = useCalendars()
  const drawn = agendaDrawn(
    { widget, size: { w, h }, text, language, stale },
    { events, calendars, locale, now },
  )
  const page = pageTapOf(props)
  if (drawn.kind === 'card') {
    return <AgendaTile data={drawn.data} onPress={page} onRetry={drawn.retry} />
  }
  return <TileView drawn={drawn.drawn} handlers={{ onPress: drawn.retry ?? page }} />
}
