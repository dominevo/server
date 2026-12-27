/** The calendars as a service (planning#1662, D1286): what a widget or an automation can name. */
import {
  CALENDARS_VIEW_FEATURE,
  defineService,
  type Locale,
  type ServiceArg,
  type ServiceDeclaration,
} from '@dominevo/types'
import { serverText } from '../shared/server-text.js'

export const CALENDARS_SERVICE_ID = 'calendars'
export const CALENDARS_SERVICE_EVENTS_MAX = 50

/** The calendar days, from today, that a name covers: where it starts and how many. */
export const CALENDAR_DAY_SPANS = {
  today: { from: 0, days: 1 },
  tomorrow: { from: 1, days: 1 },
  'in-2-days': { from: 2, days: 1 },
  'next-7-days': { from: 0, days: 7 },
} as const

/** Nothing is kept between two reads, so an answer is as old as the read itself. */
const BELIEVED_MS = 15 * 60_000

export function calendarsService(locale: Locale): ServiceDeclaration {
  const text = (key: string): string => serverText(locale, `calendars.service.${key}`)
  const when: ServiceArg = {
    key: 'when',
    label: text('when'),
    offer: {
      kind: 'enum',
      values: Object.keys(CALENDAR_DAY_SPANS).map((value) => ({
        value,
        label: text(`when.${value}`),
      })),
    },
  }
  return defineService({
    id: CALENDARS_SERVICE_ID,
    name: text('name'),
    icon: 'calendar',
    feature: CALENDARS_VIEW_FEATURE,
    item: { noun: text('calendar'), owners: ['house'], all: true },
    staleAfterMs: BELIEVED_MS,
    values: [
      {
        id: 'event.now',
        kind: 'boolean',
        label: text('event.now'),
        whenTrue: text('event.now.true'),
        whenFalse: text('event.now.false'),
        icon: 'calendar-clock',
      },
      { id: 'next.title', kind: 'text', label: text('next.title'), icon: 'calendar' },
      {
        id: 'next.startsIn',
        kind: 'number',
        quantity: 'duration',
        label: text('next.startsIn'),
        icon: 'hourglass',
      },
      {
        id: 'day.count',
        kind: 'number',
        quantity: 'count',
        label: text('day.count'),
        icon: 'list',
        args: [when],
      },
    ],
    lists: [
      {
        id: 'events',
        label: text('events'),
        key: 'id',
        max: CALENDARS_SERVICE_EVENTS_MAX,
        args: [when],
        columns: [
          { id: 'title', kind: 'text', label: text('title') },
          { id: 'startMs', kind: 'time', label: text('startMs') },
          { id: 'endMs', kind: 'time', label: text('endMs') },
          { id: 'allDay', kind: 'boolean', label: text('allDay') },
          { id: 'location', kind: 'text', label: text('location') },
          { id: 'calendar', kind: 'text', label: text('calendar') },
        ],
      },
    ],
  })
}
