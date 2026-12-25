/**
 * calendar-types — the shapes the Calendar app reads and writes, taken from the hub's own cap definitions
 * (`calendars-read`, `calendars-edit`, `app-rules`) so a field the hub renames fails to compile here. Types only: nothing of
 * `@dominevo/types` reaches the bundle.
 */
import type {
  AppRuleChangeResult,
  AppRuleKnownTarget,
  AppRuleList,
  AppRuleSources,
  AppRuleTargetOption,
  CALENDAR_REMINDERS_MAX,
  CalendarAllDayTime,
  CalendarEntry,
  CalendarEvent,
  CalendarEventDraft,
  CalendarEventUpdateDraft,
  CalendarMoveEventInput,
  CalendarMoveLoss,
  CalendarMoveRefusalReason,
  CalendarMoveResult,
  CalendarReminder,
  CalendarWriteRefusalReason,
  CalendarWriteResult,
  FollowedCalendar,
  MyCalendarNotifications,
  SaveAppRuleInput,
  SourceRule,
} from '@dominevo/types'

export type { CalendarEntry, CalendarEvent, CalendarEventDraft, CalendarMoveEventInput, CalendarMoveLoss, CalendarMoveRefusalReason, CalendarMoveResult, CalendarWriteResult }
export type {
  AppRuleChangeResult,
  AppRuleKnownTarget,
  AppRuleList,
  AppRuleSources,
  CalendarAllDayTime,
  CalendarEventUpdateDraft,
  CalendarReminder,
  FollowedCalendar,
  MyCalendarNotifications,
  SaveAppRuleInput,
  SourceRule,
}
/** The rule in the answer of a change. */
export type SavedRule = Extract<AppRuleChangeResult, { readonly status: 'saved' }>['rule']
/** A device the person may choose to receive reminders on. */
export type CalendarNotificationDestination = AppRuleTargetOption

/** The person's own reminder rule, with what may be chosen in it. */
export interface CalendarNotificationsAnswer {
  readonly settings: MyCalendarNotifications
  /** `null`: the hub could not read them, which is not "none". */
  readonly destinationOptions: readonly CalendarNotificationDestination[] | null
  /** The chosen devices as they are now; one of the choice that is missing here is gone. `null`: nothing is known about any of them. */
  readonly knownDestinations: readonly AppRuleKnownTarget[] | null
  /** What a calendar followed for the first time starts with. */
  readonly suggestedReminders: readonly CalendarReminder[]
  /** The stored rule the settings were read from. */
  readonly rule: Pick<SourceRule, 'id' | 'name' | 'rev'>
}

/** A change: an absent field is left as it is; `followed` names only the calendars it changes. */
export type CalendarNotificationsPatch = Partial<MyCalendarNotifications>

/** How many reminders one calendar or one event holds: the hub's own limit, by type. */
export type RemindersMax = typeof CALENDAR_REMINDERS_MAX
/** What a person's mute holds: nothing, a time it ends at, or no end until they switch it back on. */
export type CalendarMute = MyCalendarNotifications['mute']
type MoveRefused = Extract<CalendarMoveResult, { readonly ok: false }>

/**
 * The hub's answer to a move as this app reads it: a refusal reason or a loss a newer hub names and this build does not
 * know is still data to show and to send back, so both are plain strings here.
 */
export type MoveAnswer =
  | Extract<CalendarMoveResult, { readonly ok: true }>
  | (Omit<MoveRefused, 'reason' | 'losses'> & { readonly reason: string; readonly losses?: readonly string[] })

/** The move call as this app sends it: `accept` carries whatever the hub asked about and the person agreed to. */
export type MoveInput = Omit<CalendarMoveEventInput, 'accept'> & { readonly accept?: readonly string[] }

/** Why a write was refused. */
export type CalendarWriteRefusal = CalendarWriteRefusalReason

/** The three ways the Calendar section shows time; the coming events as a list are a section of their own (Agenda). */
export type CalendarView = 'month' | 'week' | 'day'
export const CALENDAR_VIEWS: readonly CalendarView[] = ['month', 'week', 'day']
