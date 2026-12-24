/**
 * calendar-move-model — changing the calendar of an event (planning#1501), pure.
 *
 * Which calendars an event can move to, whether the form's edits can travel with the move, the hub's input, and the
 * negotiation about what the target cannot keep: the hub answers `would-lose` with the losses and writes NOTHING; the
 * person accepts, the call is repeated with `accept`, and a loss that comes back new is asked again.
 */
import { isFormDirty, toDraft, toUpdateDraft, type EventFormState } from './calendar-form-model.js'
import type { CalendarEntry, CalendarEvent, MoveAnswer, MoveInput } from './calendar-types.js'

/** A series is moved as a whole, and only through the source's own move. */
export function isSeries(event: CalendarEvent): boolean {
  return event.seriesId !== undefined
}

/**
 * The calendars `event` can move to from `source`: switched on, shown, accepting new events, and not the one it is in. A
 * series moves only inside one account (the same integration record). The move removes the event from the source, so
 * the caller offers none when the session may not delete there.
 */
export function moveTargets(
  calendars: readonly CalendarEntry[],
  source: CalendarEntry | undefined,
  event: CalendarEvent,
): readonly CalendarEntry[] {
  if (source === undefined || !source.writes.includes('delete')) return []
  const sameAccountOnly = isSeries(event)
  return calendars.filter(
    (c) =>
      c.id !== source.id &&
      c.enabled &&
      c.visible &&
      c.writes.includes('create') &&
      (!sameAccountOnly || (source.instanceId !== undefined && c.instanceId === source.instanceId)),
  )
}

/** The form now points at another calendar than the event is in. */
export function isMoving(initial: EventFormState, state: EventFormState): boolean {
  return state.calendarId !== null && state.calendarId !== initial.calendarId
}

/** Something other than the calendar was changed. */
export function fieldsChanged(initial: EventFormState, state: EventFormState): boolean {
  return isFormDirty(initial, { ...state, calendarId: initial.calendarId })
}

/** A series move that also edits fields: the hub refuses it, so the form says so before Save. */
export function seriesMoveWithEdits(
  series: boolean,
  initial: EventFormState,
  state: EventFormState,
): boolean {
  return series && isMoving(initial, state) && fieldsChanged(initial, state)
}

/**
 * A move that also takes the event's own reminders (or its all-day switch) away: a move's event has no way to say "none of
 * its own any more", so the hub would keep them. The form says so before Save instead of losing the choice.
 */
export function moveDropsOwnReminders(initial: EventFormState, state: EventFormState): boolean {
  if (!isMoving(initial, state)) return false
  const change = toUpdateDraft(initial, state)
  return change.reminders === null || change.allDayReminder === null
}

/** Why this Save cannot be one move, as a key of the texts; `null` when it can. */
export function moveConflictKey(series: boolean, initial: EventFormState, state: EventFormState): string | null {
  if (seriesMoveWithEdits(series, initial, state)) return 'v2.calendarApp.move.seriesEdits'
  return moveDropsOwnReminders(initial, state) ? 'v2.calendarApp.move.reminderReset' : null
}

/** The hub's input for the move to `state.calendarId`; `null` when no calendar is chosen. */
export function moveInput(
  editing: CalendarEvent,
  initial: EventFormState,
  state: EventFormState,
  accept: readonly string[],
): MoveInput | null {
  if (state.calendarId === null) return null
  const base = {
    calendarId: editing.calendarId,
    eventId: editing.id,
    targetCalendarId: state.calendarId,
  }
  const accepted = accept.length > 0 ? { accept: [...accept] } : {}
  if (isSeries(editing)) return { ...base, scope: 'series', ...accepted }
  return {
    ...base,
    ...(fieldsChanged(initial, state) ? { event: toDraft(state) } : {}),
    ...accepted,
  }
}

type MoveRefusal = Extract<MoveAnswer, { readonly ok: false }>
type MoveDone = Extract<MoveAnswer, { readonly ok: true }>

export type MoveEnd =
  | { readonly kind: 'done'; readonly result: MoveDone }
  | { readonly kind: 'refused'; readonly result: MoveRefusal }
  | { readonly kind: 'declined' }
  /** The form the move started from is gone: nothing more was asked or sent. */
  | { readonly kind: 'abandoned' }
  /** The hub kept asking past the bound. */
  | { readonly kind: 'gave-up' }

/** Each round accepts at least one new loss, and there are few; this only stops a hub that never settles. */
export const MAX_ROUNDS = 10

export interface MoveSteps {
  readonly send: (accept: readonly string[]) => Promise<MoveAnswer>
  /** Gets only the losses not yet accepted; answers whether the person goes on. */
  readonly ask: (losses: readonly string[]) => Promise<boolean>
  /** False once the form the move started from is gone: it is checked before every question and every resend. */
  readonly current: () => boolean
}

/**
 * Send the move, ask about what the hub says would be lost, and send again with everything accepted so far. A refusal of
 * any other kind, an unknown outcome, or a `would-lose` that names nothing new ends it: asking again could not change the
 * answer.
 */
export async function negotiateMove({ send, ask, current }: MoveSteps): Promise<MoveEnd> {
  let accepted: readonly string[] = []
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const result = await send(accepted)
    if (result.ok) return { kind: 'done', result }
    if (result.reason !== 'would-lose' || result.outcomeUnknown === true) return { kind: 'refused', result }
    const fresh = (result.losses ?? []).filter((loss) => !accepted.includes(loss))
    if (fresh.length === 0) return { kind: 'refused', result }
    if (!current()) return { kind: 'abandoned' }
    if (!(await ask(fresh))) return { kind: 'declined' }
    if (!current()) return { kind: 'abandoned' }
    accepted = [...accepted, ...fresh]
  }
  return { kind: 'gave-up' }
}
