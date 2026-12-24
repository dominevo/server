/**
 * The reminder choices of an event on the write path (planning#1452), laid around the plain
 * writer. A calendar that stores reminders gets them written; for every other calendar the hub
 * keeps them. Whether an all-day event is reminded at all is always the hub's and is never written
 * to a source. A successful write asks the reminder plan to be recomputed.
 */
import type {
  CalendarEvent,
  CalendarEventDraft,
  CalendarEventUpdateDraft,
  CalendarReminder,
  CalendarWriteResult,
  ICalendarsEditProvider,
  IScopedLogger,
} from '@dominevo/types'
import { createHash } from 'node:crypto'
import {
  CalendarReminderExceptions,
  isEmptyChoice,
  singleEventEndOf,
  type ReminderChoice,
} from './calendar-reminder-exceptions.js'
import {
  CALENDAR_LISTING_FRESH_MS,
  localCalendarIdOf,
  owningSourceOf,
  stampCalendarId,
  type CalendarListingMemo,
  type CalendarSourceEntry,
} from './calendars-checked-read.js'
import { messageOf, withTimeout } from './calendars-write-access.js'

export interface ReminderEditDeps {
  readonly exceptions: CalendarReminderExceptions
  readonly sources: () => readonly CalendarSourceEntry[]
  readonly timeoutMs: number
  readonly logger: IScopedLogger
  readonly now: () => number
  /** The lists of calendars the sources answered lately: a write asks again only without one. */
  readonly listing?: CalendarListingMemo
  /** Something that changes what fires was written; the event it was, when it is known. */
  readonly onWritten: (change: { readonly calendarId: string; readonly eventId?: string }) => void
}

type ReminderFields = Pick<CalendarEventUpdateDraft, 'allDay' | 'reminders' | 'allDayReminder'>

const ALL_DAY_TAKES_NO_MINUTES =
  'an all-day event has one reminder, at the time each person chose; it takes no minutes of its own'
const ONLY_ALL_DAY_SWITCHES = 'only an all-day event can switch its all-day reminder'

/** Why this combination cannot be saved, or `null`. */
export function reminderFieldsProblem(draft: ReminderFields): string | null {
  if (draft.allDay === true && (draft.reminders ?? []).length > 0) return ALL_DAY_TAKES_NO_MINUTES
  if (draft.allDay !== true && typeof draft.allDayReminder === 'boolean') {
    return ONLY_ALL_DAY_SWITCHES
  }
  return null
}

/** The draft a source is given: never the all-day switch, the reminders only when it stores them. */
function forSource<T extends CalendarEventDraft | CalendarEventUpdateDraft>(
  draft: T,
  stores: boolean,
): Omit<T, 'reminders' | 'allDayReminder'> & Pick<T, 'reminders'> {
  const { reminders, allDayReminder: _hubOnly, ...rest } = draft
  return { ...rest, ...(stores && reminders !== undefined ? { reminders } : {}) }
}

/**
 * What a log line says about an event: a short hash, the same for the same event, that names
 * neither the calendar nor the event (D1234: a log never names a calendar).
 */
export function eventLogRef(calendarId: string, eventId: string): string {
  return createHash('sha256').update(`${calendarId}\u0000${eventId}`).digest('hex').slice(0, 12)
}

export function withReminderChoices(
  inner: ICalendarsEditProvider,
  deps: ReminderEditDeps,
): ICalendarsEditProvider {
  const invalid = (op: string, calendarId: string, detail: string): CalendarWriteResult => {
    deps.logger.info('calendar write refused', {
      meta: { op, sourceId: sourceIdOf(calendarId), reason: 'invalid', detail },
    })
    return { ok: false, reason: 'invalid', detail }
  }

  /** The source a calendar belongs to: what a log line may say about where a write went. */
  function sourceIdOf(calendarId: string): string | null {
    return owningSourceOf(calendarId, deps.sources())?.id ?? null
  }

  /**
   * Unknown (the source did not answer) reads as "does not store": the hub then keeps them. A list
   * the source answered in the last few minutes is used as it is: whether a calendar stores
   * reminders does not change between two writes.
   */
  async function storesReminders(calendarId: string): Promise<boolean> {
    const sources = deps.sources()
    const source = owningSourceOf(calendarId, sources)
    const localId = source === null ? null : localCalendarIdOf(calendarId, source.id)
    if (source === null || localId === null) return false
    const recent = deps.listing?.recent(source.id, CALENDAR_LISTING_FRESH_MS) ?? null
    if (recent !== null) {
      return recent.find((c) => c.id === calendarId)?.storesReminders === true
    }
    try {
      const listed = await withTimeout(source.provider.listCalendars(), deps.timeoutMs)
      deps.listing?.remember(
        source.id,
        listed.map((cal) => ({
          id: stampCalendarId(source.id, cal.id),
          name: cal.name,
          sourceId: source.id,
          storesReminders: cal.storesReminders === true,
        })),
      )
      return listed.find((c) => c.id === localId)?.storesReminders === true
    } catch {
      return false
    }
  }

  /** The event as its source holds it, under aggregated ids; `null` when it cannot be read. */
  async function readAtSource(calendarId: string, eventId: string): Promise<CalendarEvent | null> {
    const source = owningSourceOf(calendarId, deps.sources())
    const getEvent = source?.provider.getEvent
    if (source === null || getEvent === undefined) return null
    const localCalendarId = localCalendarIdOf(calendarId, source.id)
    const localEventId = localCalendarIdOf(eventId, source.id)
    if (localCalendarId === null || localEventId === null) return null
    try {
      const got = await withTimeout(
        getEvent.call(source.provider, { calendarId: localCalendarId, eventId: localEventId }),
        deps.timeoutMs,
      )
      if (!got.ok) return null
      const { seriesId, ...rest } = got.event
      return {
        ...rest,
        id: eventId,
        calendarId,
        ...(seriesId !== undefined ? { seriesId: stampCalendarId(source.id, seriesId) } : {}),
      }
    } catch {
      return null
    }
  }

  /** Saves a choice. The event is already written, so a failure here is logged, not returned. */
  async function keep(
    calendarId: string,
    eventId: string,
    save: () => Promise<void>,
  ): Promise<void> {
    try {
      await save()
    } catch (err: unknown) {
      deps.logger.error('the reminder choice of a calendar event was not saved', {
        meta: { event: eventLogRef(calendarId, eventId), error: messageOf(err) },
      })
    }
  }

  return {
    createEvent: async (input) => {
      const problem = reminderFieldsProblem(input.event)
      if (problem !== null) return invalid('create', input.calendarId, problem)
      const stores = await storesReminders(input.calendarId)
      const result = await inner.createEvent({ ...input, event: forSource(input.event, stores) })
      if (!result.ok) return result
      deps.onWritten({ calendarId: input.calendarId })
      const { reminders, allDayReminder } = input.event
      const kept: ReminderChoice = {
        ...(!stores && reminders !== undefined ? { reminders } : {}),
        ...(allDayReminder !== undefined ? { allDayReminder } : {}),
      }
      if (isEmptyChoice(kept)) return result
      const created = result.event
      if (created === undefined) {
        deps.logger.warn(
          'the reminder choice of a new calendar event was not kept: the source did not name the event',
          { meta: { sourceId: sourceIdOf(input.calendarId) } },
        )
        return result
      }
      await keep(input.calendarId, created.id, () =>
        deps.exceptions.replace(
          input.calendarId,
          created.id,
          kept,
          deps.now(),
          singleEventEndOf(created, created.id),
        ),
      )
      return {
        ok: true,
        event: {
          ...created,
          ...(kept.reminders !== undefined ? { reminders: [...kept.reminders] } : {}),
          ...(kept.allDayReminder !== undefined ? { allDayReminder: kept.allDayReminder } : {}),
        },
      }
    },

    updateEvent: async (input) => {
      const problem = reminderFieldsProblem(input.event)
      if (problem !== null) return invalid('update', input.calendarId, problem)
      const stores = await storesReminders(input.calendarId)
      const result = await inner.updateEvent({ ...input, event: forSource(input.event, stores) })
      if (!result.ok) return result
      deps.onWritten({ calendarId: input.calendarId, eventId: input.eventId })
      const { reminders, allDayReminder } = input.event
      // What the source now holds is no longer the hub's to keep.
      const hubReminders: readonly CalendarReminder[] | null | undefined =
        stores && reminders !== undefined ? null : reminders
      await keep(input.calendarId, input.eventId, async () => {
        await deps.exceptions.patch(
          input.calendarId,
          input.eventId,
          {
            ...(hubReminders !== undefined ? { reminders: hubReminders } : {}),
            ...(allDayReminder !== undefined ? { allDayReminder } : {}),
          },
          deps.now(),
          // Without the event in the answer the hub cannot tell one event from a series.
          singleEventEndOf(result.event, input.eventId),
        )
      })
      return result
    },

    deleteEvent: async (input) => {
      const result = await inner.deleteEvent(input)
      if (!result.ok) return result
      deps.onWritten({ calendarId: input.calendarId, eventId: input.eventId })
      await keep(input.calendarId, input.eventId, () =>
        deps.exceptions.remove(input.calendarId, input.eventId),
      )
      return result
    },

    moveEvent: async (input) => {
      if (input.event !== undefined) {
        const problem = reminderFieldsProblem(input.event)
        if (problem !== null) {
          deps.logger.info('calendar write refused', {
            meta: {
              op: 'move',
              sourceId: sourceIdOf(input.calendarId),
              reason: 'invalid',
              detail: problem,
            },
          })
          return { ok: false, reason: 'invalid', detail: problem }
        }
      }
      // Read BEFORE the move: afterwards the event is gone from where these are kept.
      const atSource = await readAtSource(input.calendarId, input.eventId)
      const oldKey =
        input.scope === 'series' && atSource?.seriesId !== undefined
          ? atSource.seriesId
          : input.eventId
      let before: ReminderChoice = {}
      try {
        before = (await deps.exceptions.get(input.calendarId, oldKey)) ?? {}
      } catch (err: unknown) {
        deps.logger.warn('the reminder choice of a moved calendar event could not be read', {
          meta: { event: eventLogRef(input.calendarId, input.eventId), error: messageOf(err) },
        })
      }
      const targetStores = await storesReminders(input.targetCalendarId)
      const result = await inner.moveEvent({
        ...input,
        ...(input.event !== undefined ? { event: forSource(input.event, targetStores) } : {}),
      })
      if (!result.ok) return result
      deps.onWritten({ calendarId: input.calendarId, eventId: oldKey })
      const reminders = input.event?.reminders ?? before.reminders ?? atSource?.reminders
      const allDayReminder = input.event?.allDayReminder ?? before.allDayReminder
      const kept: ReminderChoice = {
        ...(!targetStores && reminders !== undefined ? { reminders } : {}),
        ...(allDayReminder !== undefined ? { allDayReminder } : {}),
      }
      const moved = result.event
      if (moved === undefined) {
        if (!isEmptyChoice(kept)) {
          deps.logger.warn(
            'the reminder choice of a moved calendar event was not carried: the source did not name the event',
            { meta: { sourceId: sourceIdOf(input.targetCalendarId) } },
          )
        }
        return result
      }
      const newKey =
        input.scope === 'series' && moved.seriesId !== undefined ? moved.seriesId : moved.id
      await keep(input.targetCalendarId, newKey, async () => {
        await deps.exceptions.replace(
          input.targetCalendarId,
          newKey,
          kept,
          deps.now(),
          input.scope === 'series' ? { endMs: null } : singleEventEndOf(moved, newKey),
        )
        const sameRow = input.targetCalendarId === input.calendarId && newKey === oldKey
        // Still in the source (the delete after the copy did not complete): its choice stays.
        if (!sameRow && result.leftInSource === undefined) {
          await deps.exceptions.remove(input.calendarId, oldKey)
        }
      })
      return result
    },
  }
}
