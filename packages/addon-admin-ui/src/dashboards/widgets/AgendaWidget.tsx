/** The next events of the calendars, for who may read them. */
import type { CalendarEntry } from '@dominevo/types'
import { Skeleton } from '@dominevo/ui-library'
import { CalendarDays } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useCalendars, useNextEvents } from '../data/use-calendars'
import type { WidgetRead } from '../data/widget-read'
import { type AgendaDay, type AgendaItem, agendaDays, midnight } from '../model/agenda'
import { ListTile } from './ListTile'
import { MissingTile, NotReadLink, TileLink } from './TileCard'
import { useMinute } from './use-minute'
import { type CoreWidgetProps, listSetting, textSetting } from './widget-props'

interface AgendaNoteProps {
  readonly calendars: WidgetRead<readonly CalendarEntry[]>
  readonly chosen: readonly string[]
  /** No event is listed. */
  readonly empty: boolean
}

type NameOf = (calendarId: string) => string

function useWhen(): (when: AgendaItem['when']) => string {
  const { t, i18n } = useTranslation()
  return (when) => {
    if (when === 'all-day') return t('dashboards.agenda.allDay')
    if (when === 'running') return t('dashboards.agenda.running')
    const format = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' })
    return format.format(when.startMs)
  }
}

function useDayName(now: number): (dayMs: number) => string {
  const { t, i18n } = useTranslation()
  const format = new Intl.DateTimeFormat(i18n.language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  return (dayMs) => {
    if (dayMs === midnight(now)) return t('dashboards.agenda.today')
    if (dayMs === midnight(now, 1)) return t('dashboards.agenda.tomorrow')
    return format.format(dayMs)
  }
}

interface DayListProps {
  readonly day: AgendaDay
  readonly name: string
  readonly nameOf: NameOf
}

function DayList({ day, name, nameOf }: DayListProps): ReactNode {
  const whenOf = useWhen()
  return (
    <section>
      <h3 className="pb-1 text-xs font-semibold text-foreground-muted">{name}</h3>
      <ul className="flex flex-col gap-1.5">
        {day.items.map(({ id, title, when, calendarId }) => (
          <li key={id} className="flex items-baseline gap-2.5 text-sm">
            <span className="shrink-0 text-xs leading-4 tabular-nums text-foreground-muted">
              {whenOf(when)}
            </span>
            <span className="min-w-0 flex-1 truncate text-foreground">{title}</span>
            <span className="max-w-2/5 shrink-0 truncate text-xs text-foreground-subtle">
              {nameOf(calendarId)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Asked for, and the hub cannot read them now: nothing on them is not "no events". */
const unreadOf = (
  calendars: readonly CalendarEntry[],
  chosen: readonly string[],
): readonly string[] =>
  calendars
    .filter(({ id, readBlocked }) => readBlocked && (chosen.length === 0 || chosen.includes(id)))
    .map(({ name }) => name)

/** Under the events, or in their place: what is not known, or why there are none. */
function AgendaNote({ calendars, chosen, empty }: AgendaNoteProps): ReactNode {
  const { t } = useTranslation()
  if (calendars.status === 'pending') return empty ? <Skeleton className="h-16 w-full" /> : null
  if (calendars.status !== 'ok') {
    const unreadLine = t('dashboards.agenda.calendarsUnread')
    return (
      <p className="text-xs text-warning">
        {calendars.status === 'failed' ? (
          <TileLink onPress={calendars.retry} inPicture={unreadLine}>
            {t('dashboards.agenda.calendarsRetry')}
          </TileLink>
        ) : (
          unreadLine
        )}
      </p>
    )
  }
  const unread = unreadOf(calendars.data, chosen)
  if (unread.length > 0) {
    return (
      <p className="text-xs text-warning">
        {t('dashboards.agenda.unread', { names: unread.join(', ') })}
      </p>
    )
  }
  if (!empty) return null
  const gone = chosen.length > 0 && !calendars.data.some(({ id }) => chosen.includes(id))
  return (
    <p className="text-sm text-foreground-muted">
      {t(gone ? 'dashboards.agenda.calendarsGone' : 'dashboards.agenda.none')}
    </p>
  )
}

export function AgendaWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const now = useMinute()
  const chosen = listSetting(widget, 'calendarIds')
  const events = useNextEvents(chosen, now)
  const calendars = useCalendars()
  const dayName = useDayName(now)
  const name = textSetting(widget, 'title') ?? t('dashboards.widget.agenda')

  if (events.status === 'denied') {
    return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
  }
  if (events.status === 'failed') {
    return (
      <MissingTile icon={CalendarDays} name={name} line={<NotReadLink onPress={events.retry} />} />
    )
  }
  const known = calendars.status === 'ok' ? calendars.data : []
  const nameOf: NameOf = (id) => known.find((one) => one.id === id)?.name ?? ''
  const days = events.status === 'ok' ? agendaDays(events.data, now) : null
  return (
    <ListTile icon={CalendarDays} name={name} look={widget.look}>
      {days === null ? (
        <Skeleton className="h-full w-full" />
      ) : (
        <div className="flex flex-col gap-2.5">
          {days.map((day) => (
            <DayList key={day.dayMs} day={day} name={dayName(day.dayMs)} nameOf={nameOf} />
          ))}
          <AgendaNote calendars={calendars} chosen={chosen} empty={days.length === 0} />
        </div>
      )}
    </ListTile>
  )
}
