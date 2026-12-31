/** The next events of the calendars: each with its day, its time and its calendar. */
import type { CalendarEntry, CalendarEvent } from '@dominevo/types'
import type { WidgetRead } from '../../dashboards/data/widget-read'
import {
  type AgendaItem,
  agendaDays,
  areGone,
  midnight,
  unreadOf,
} from '../../dashboards/model/agenda'
import { formatsIn } from '../../dashboards/model/clock'
import { listSetting, textSetting } from '../../dashboards/model/widget-name'
import type { AgendaRow, AgendaTileData } from '../tiles/AgendaTile'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { quietTile } from './plain'
import { stateOf } from './state'

export interface AgendaReads {
  readonly events: WidgetRead<readonly CalendarEvent[]>
  readonly calendars: WidgetRead<readonly CalendarEntry[]>
  /** The phone's: its language and its region. */
  readonly locale: string
  readonly now: number
}

export type AgendaDrawn =
  | { readonly kind: 'card'; readonly data: AgendaTileData; readonly retry?: () => void }
  | { readonly kind: 'line'; readonly drawn: Drawn; readonly retry?: () => void }

/** "20:30" today, "Tomorrow 09:00", "Mon 29 Mar, all day". */
function whenWords(
  { text }: MapContext,
  { locale, now }: AgendaReads,
): (dayMs: number, when: AgendaItem['when']) => string {
  const formatOf = formatsIn(locale, undefined)
  const time = formatOf({ hour: '2-digit', minute: '2-digit' })
  const date = formatOf({ weekday: 'short', day: 'numeric', month: 'short' })
  return (dayMs, when) => {
    // What began before today is listed under today.
    if (when === 'running') return text('dashboardsApp.agenda.running')
    const at = when === 'all-day' ? null : time.format(when.startMs)
    if (dayMs === midnight(now)) return at ?? text('dashboardsApp.agenda.allDay')
    const day =
      dayMs === midnight(now, 1) ? text('dashboardsApp.agenda.tomorrow') : date.format(dayMs)
    return at === null
      ? text('dashboardsApp.agenda.dayAllDay', { day })
      : text('dashboardsApp.agenda.dayAt', { day, time: at })
  }
}

function rowsOf(context: MapContext, reads: AgendaReads): readonly AgendaRow[] {
  const { events, calendars, now } = reads
  if (events.status !== 'ok') return []
  const known = calendars.status === 'ok' ? calendars.data : []
  const whenOf = whenWords(context, reads)
  return agendaDays(events.data, now).flatMap(({ dayMs, items }) =>
    items.map(({ id, title, when, calendarId }) => {
      const calendar = known.find((one) => one.id === calendarId)
      const said = whenOf(dayMs, when)
      return {
        key: `${calendarId}:${id}`,
        title,
        when: said,
        calendar: calendar?.name ?? '',
        ...(calendar && { color: calendar.color }),
      }
    }),
  )
}

/** What is not known, or why there are none; none where the list says it all. */
function noteOf({ widget, text }: MapContext, reads: AgendaReads, empty: boolean): string | null {
  const { events, calendars } = reads
  if (events.status === 'denied') return text('dashboardsApp.tile.gone')
  if (events.status === 'failed') return text('dashboardsApp.events.retry')
  if (events.status === 'pending') return text('dashboardsApp.tile.loading')
  if (calendars.status === 'pending') return empty ? text('dashboardsApp.tile.loading') : null
  if (calendars.status === 'failed') return text('dashboardsApp.agenda.calendarsRetry')
  if (calendars.status === 'denied') return text('dashboardsApp.agenda.calendarsUnread')
  const chosen = listSetting(widget, 'calendarIds')
  const unread = unreadOf(calendars.data, chosen)
  if (unread.length > 0) {
    return text('dashboardsApp.agenda.unread', { names: unread.join(', ') })
  }
  if (!empty) return null
  const why = areGone(calendars.data, chosen) ? 'calendarsGone' : 'none'
  return text(`dashboardsApp.agenda.${why}`)
}

function retryOf({ events, calendars }: AgendaReads): (() => void) | undefined {
  if (events.status === 'failed') return events.retry
  return calendars.status === 'failed' ? calendars.retry : undefined
}

const isOld = <T>(read: WidgetRead<T>): boolean => read.status === 'ok' && read.stale === true

export function agendaDrawn(context: MapContext, reads: AgendaReads): AgendaDrawn {
  const { widget, size, text } = context
  const name = textSetting(widget, 'title') ?? text('dashboardsApp.widget.agenda')
  const rows = rowsOf(context, reads)
  const note = noteOf(context, reads, rows.length === 0)
  const old = context.stale || isOld(reads.events) || isOld(reads.calendars)
  const aged = { ...context, stale: old && reads.events.status !== 'pending' }
  const retry = retryOf(reads)
  const again = retry === undefined ? {} : { retry }
  if (size.w < 2 || size.h < 2) {
    const [next] = rows
    // A note says that a part was not read: the next of the rest would pass for the next of all.
    const line = note ?? (next ? `${next.when} ${next.title}` : '')
    return {
      kind: 'line',
      drawn: quietTile(aged, { name, line, icon: 'calendar-days' }),
      ...again,
    }
  }
  return {
    kind: 'card',
    data: {
      ...stateOf(aged, 'ok'),
      size: drawingSize(size, size.h),
      name,
      nameHidden: widget.look?.title === 'hidden',
      rows,
      ...(note !== null && { note }),
    },
    ...again,
  }
}
