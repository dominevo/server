/**
 * `calendars-read` (planning#1364): the reads of the `calendars` aggregator, for a person.
 * Who may call is the `calendars.view` feature, decided by the router before this runs; this
 * provider only bounds the window and delegates.
 */
import {
  CALENDARS_READ_MAX_RANGE_DAYS,
  CALENDARS_READ_RANGE_ERROR_CODE,
  type ICalendarsProvider,
  type CalendarsReadCheckedResult,
  type ICalendarsReadProvider,
  type IScopedLogger,
} from '@dominevo/types'
import {
  type CalendarsCheckedReadDeps,
  listCalendarsChecked,
  readCalendarsChecked,
} from './calendars-checked-read.js'

const DAY_MS = 86_400_000

/** A window the read refuses: wider than the limit, or not a forward range. */
export class CalendarRangeError extends Error {
  readonly code: typeof CALENDARS_READ_RANGE_ERROR_CODE = CALENDARS_READ_RANGE_ERROR_CODE
  constructor(reason: string) {
    super(`${CALENDARS_READ_RANGE_ERROR_CODE}: ${reason}`)
    this.name = 'CalendarRangeError'
  }
}

interface ReadWindow {
  readonly startMs: number
  readonly endMs: number
}

function refuseWindow(input: ReadWindow, logger: IScopedLogger): void {
  if (!Number.isFinite(input.startMs) || !Number.isFinite(input.endMs)) {
    logger.warn('calendars-read refused: window is not finite', {
      meta: { startMs: input.startMs, endMs: input.endMs },
    })
    throw new CalendarRangeError('startMs and endMs must be finite numbers')
  }
  const spanMs = input.endMs - input.startMs
  if (input.startMs < 0 || spanMs < 0 || spanMs > CALENDARS_READ_MAX_RANGE_DAYS * DAY_MS) {
    logger.warn('calendars-read refused: window out of range', {
      meta: { startMs: input.startMs, endMs: input.endMs },
    })
    throw new CalendarRangeError(
      input.startMs < 0
        ? 'startMs is before the epoch'
        : spanMs < 0
          ? 'endMs is before startMs'
          : `the window is ${Math.ceil(spanMs / DAY_MS)} days, the limit is ${CALENDARS_READ_MAX_RANGE_DAYS} days`,
    )
  }
}

/**
 * The person waits, and who asks for them stops waiting after 10 seconds: together these stay below
 * it, however many calendars there are. What did not fit is unread.
 */
export const CHECKED_READ_LIMITS = { listMs: 3_000, startWithinMs: 2_000, eachMs: 4_000 } as const

/** Every calendar the sources list, read one by one; a source that lists none has no names. */
async function readChecked(
  read: CalendarsCheckedReadDeps,
  { startMs, endMs }: ReadWindow,
): Promise<CalendarsReadCheckedResult> {
  const { listMs, startWithinMs, eachMs } = CHECKED_READ_LIMITS
  const within = (ms: number): number => Math.min(read.timeoutMs, ms)
  const { calendars, unanswered } = await listCalendarsChecked({
    ...read,
    timeoutMs: within(listMs),
  })
  const names = new Map(calendars.map((calendar) => [calendar.id, calendar.name]))
  const { events, unread } = await readCalendarsChecked(
    { ...read, timeoutMs: within(eachMs) },
    { startMs, endMs, calendarIds: [...names.keys()], startWithinMs },
  )
  return {
    events,
    unread: [
      ...unread.map(({ calendarId, reason }) => ({ name: names.get(calendarId) ?? null, reason })),
      ...unanswered.map(() => ({ name: null, reason: 'unreachable' as const })),
    ],
  }
}

export function createCalendarsReadProvider(
  calendars: Pick<ICalendarsProvider, 'listCalendars' | 'listEvents'>,
  logger: IScopedLogger,
  read: CalendarsCheckedReadDeps,
): ICalendarsReadProvider {
  return {
    listCalendars: async () => calendars.listCalendars(),
    listEvents: async (input) => {
      refuseWindow(input, logger)
      return calendars.listEvents(input)
    },
    listEventsChecked: async (input) => {
      refuseWindow(input, logger)
      return readChecked(read, input)
    },
  }
}
