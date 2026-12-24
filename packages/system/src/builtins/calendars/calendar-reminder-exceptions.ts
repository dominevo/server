/**
 * The reminder choices the hub keeps per event (planning#1452), and how they are laid over what
 * the sources answer. A row is found by the event's own id first, then by its series id: a choice
 * saved for one occurrence wins over the one saved for the series.
 */
import { createHash } from 'node:crypto'
import type {
  CalendarEvent,
  CalendarReminder,
  RecordKindHandle,
  RecordsAccess,
} from '@dominevo/types'
import {
  CalendarReminderExceptionBodySchema,
  calendarsRecordKinds,
  type CalendarReminderExceptionBody,
} from './record-kinds.js'

const PAGE = 200

/** How long the choice of a single event is kept after the event ended. */
export const REMINDER_CHOICE_KEEP_AFTER_END_MS: number = 7 * 24 * 60 * 60 * 1000

/**
 * What a write knows about the event a choice is saved for. `endMs` is given ONLY for one event
 * that is neither a series nor part of one; anything else is `null` and is never removed by age.
 */
export interface ReminderChoiceEvent {
  readonly endMs: number | null
}

/** Whether the event of a choice is still read, or cannot be told right now: its row then stays. */
export type ReminderChoiceStillThere = (calendarId: string, eventId: string) => boolean

/** The end of a written event when it is safe to forget its choice after it: a single event. */
export function singleEventEndOf(
  event: { readonly id: string; readonly endMs: number; readonly seriesId?: string } | undefined,
  savedUnderId: string,
): ReminderChoiceEvent {
  if (event === undefined || event.seriesId !== undefined || event.id !== savedUnderId) {
    return { endMs: null }
  }
  return { endMs: event.endMs }
}

/** The part of a row that changes what fires. */
export interface ReminderChoice {
  readonly reminders?: readonly CalendarReminder[]
  readonly allDayReminder?: boolean
}

/** `null` clears a field, absent leaves it as it is. */
export interface ReminderChoicePatch {
  readonly reminders?: readonly CalendarReminder[] | null
  readonly allDayReminder?: boolean | null
}

export type ReminderChoices = ReadonlyMap<string, ReminderChoice>

function keyOf(calendarId: string, eventId: string): string {
  return `${calendarId}\u0000${eventId}`
}

/** A single-column key built from both ids: an event id is unique only inside its calendar. */
function rowId(calendarId: string, eventId: string): string {
  return createHash('sha256').update(keyOf(calendarId, eventId)).digest('hex').slice(0, 40)
}

function choiceOf(body: CalendarReminderExceptionBody): ReminderChoice {
  return {
    ...(body.reminders !== undefined ? { reminders: body.reminders } : {}),
    ...(body.allDayReminder !== undefined ? { allDayReminder: body.allDayReminder } : {}),
  }
}

export function isEmptyChoice(choice: ReminderChoice): boolean {
  return choice.reminders === undefined && choice.allDayReminder === undefined
}

/** The events with the hub's choices laid over them. */
export function overlayReminderChoices(
  events: readonly CalendarEvent[],
  choices: ReminderChoices,
): readonly CalendarEvent[] {
  if (choices.size === 0) return events
  return events.map((event) => {
    const choice =
      choices.get(keyOf(event.calendarId, event.id)) ??
      (event.seriesId !== undefined
        ? choices.get(keyOf(event.calendarId, event.seriesId))
        : undefined)
    if (choice === undefined) return event
    return {
      ...event,
      ...(choice.reminders !== undefined ? { reminders: [...choice.reminders] } : {}),
      ...(choice.allDayReminder !== undefined ? { allDayReminder: choice.allDayReminder } : {}),
    }
  })
}

export class CalendarReminderExceptions {
  constructor(private readonly kind: RecordKindHandle<CalendarReminderExceptionBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): CalendarReminderExceptions {
    return new CalendarReminderExceptions(records.kind(calendarsRecordKinds['reminder-exceptions']))
  }

  async get(calendarId: string, eventId: string): Promise<ReminderChoice | null> {
    const row = await this.kind.get(rowId(calendarId, eventId))
    if (row === null) return null
    return choiceOf(CalendarReminderExceptionBodySchema.parse(row.data))
  }

  /** Applies the patch; a row left with nothing to say is deleted. Returns what is kept now. */
  async patch(
    calendarId: string,
    eventId: string,
    patch: ReminderChoicePatch,
    nowMs: number,
    event: ReminderChoiceEvent = { endMs: null },
  ): Promise<ReminderChoice> {
    if (patch.reminders === undefined && patch.allDayReminder === undefined) {
      return (await this.get(calendarId, eventId)) ?? {}
    }
    const current = (await this.get(calendarId, eventId)) ?? {}
    const reminders = patch.reminders === undefined ? current.reminders : patch.reminders
    const allDayReminder =
      patch.allDayReminder === undefined ? current.allDayReminder : patch.allDayReminder
    const next: ReminderChoice = {
      ...(reminders !== undefined && reminders !== null ? { reminders } : {}),
      ...(allDayReminder !== undefined && allDayReminder !== null ? { allDayReminder } : {}),
    }
    await this.replace(calendarId, eventId, next, nowMs, event)
    return next
  }

  async replace(
    calendarId: string,
    eventId: string,
    choice: ReminderChoice,
    nowMs: number,
    event: ReminderChoiceEvent = { endMs: null },
  ): Promise<void> {
    const id = rowId(calendarId, eventId)
    if (isEmptyChoice(choice)) {
      await this.kind.delete(id)
      return
    }
    const data = CalendarReminderExceptionBodySchema.parse({
      calendarId,
      eventId,
      ...choice,
      ...(event.endMs !== null ? { eventEndMs: event.endMs } : {}),
      updatedAt: nowMs,
    })
    await this.kind.put({ id, data })
  }

  async remove(calendarId: string, eventId: string): Promise<void> {
    await this.kind.delete(rowId(calendarId, eventId))
  }

  /** Every stored row, read once. A failed read throws. */
  private async rows(): Promise<
    readonly { readonly id: string; readonly body: CalendarReminderExceptionBody }[]
  > {
    const out: { readonly id: string; readonly body: CalendarReminderExceptionBody }[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) {
        out.push({ id: row.id, body: CalendarReminderExceptionBodySchema.parse(row.data) })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  /**
   * Every choice kept for these calendars, from ONE read of the kind however many calendars are
   * asked for. A failed read THROWS: a caller that plans reminders must not go on as if no event
   * had a choice of its own.
   */
  async forCalendars(calendarIds: readonly string[]): Promise<ReminderChoices> {
    const wanted = new Set(calendarIds)
    const out = new Map<string, ReminderChoice>()
    if (wanted.size === 0) return out
    for (const { body } of await this.rows()) {
      if (!wanted.has(body.calendarId)) continue
      out.set(keyOf(body.calendarId, body.eventId), choiceOf(body))
    }
    return out
  }

  /**
   * Removes the choices of single events that ended more than
   * {@link REMINDER_CHOICE_KEEP_AFTER_END_MS} ago. A row without `eventEndMs` (a series, or an
   * event the hub could not tell from one) is never touched, and neither is one the caller says
   * is `stillThere`: an event that became a series after its choice was saved is still read long
   * after its first end. Returns how many rows went.
   */
  async pruneEnded(nowMs: number, stillThere: ReminderChoiceStillThere): Promise<number> {
    const ended = (await this.rows())
      .filter(
        ({ body }) =>
          body.eventEndMs !== undefined &&
          body.eventEndMs + REMINDER_CHOICE_KEEP_AFTER_END_MS < nowMs &&
          !stillThere(body.calendarId, body.eventId),
      )
      .map(({ id }) => id)
    if (ended.length === 0) return 0
    return this.kind.deleteMany(ended)
  }
}
