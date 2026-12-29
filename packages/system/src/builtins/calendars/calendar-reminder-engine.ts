/**
 * The calendar reminder engine (planning#1452): a SYNC pass keeps the stored plan equal to what
 * the calendars and every person's rule ask for, a FIRE pass raises what is due through
 * `notification-send`.
 *
 * A reminder goes to the destinations the person chose, and to nobody else: none chosen, or none of
 * them usable, sends nothing (planning#1574).
 *
 * What a failed read may do (D49): nothing. A plan row is cancelled only when the rule that asked
 * for it is gone, when the event is still there and no longer asks for it, or when two complete
 * reads in a row did not contain the event. A calendar that does not answer leaves its rows
 * planned, and they fire from the copy frozen in the row.
 *
 * A destination that cannot be told now (its addon is installed and not running, the send door
 * could not store it) stays owed while the others get theirs: the row stays `planned`, names who
 * already took it in `handedTo`, and only the rest are asked again until the reminder is too late.
 * That is logged when it starts, when it changes and when it ends, not at every try.
 */
import {
  DEFAULT_LOCALE,
  OPEN_APP_CALENDAR,
  calendarAccessOf,
  keepInFrontField,
  keepInFrontMinOf,
  logLeftOut,
  raiseDrawn,
  refusalReason,
  sameMisses,
  SUPPORTED_LOCALES,
  calendarDate,
  comingDay,
  usableDestinations,
  type CalendarEvent,
  type CalendarPerson,
  type ComingDay,
  type DestinationMiss,
  type IScopedLogger,
  type Locale,
  type MyCalendarNotifications,
  type RuleDelivery,
  type NotificationBlocks,
  type NotificationCancelInput,
  type NotificationCancelOutput,
  type NotificationRaiseInput,
  type NotificationRaiseOutput,
  type NotificationRaiseResult,
  type NotificationSendRecipient,
  type NotificationTargetsRead,
  type UsableDestinations,
} from '@dominevo/types'
import { calendarDayBlocks, type CalendarColorOf, type DayDrawing } from './calendar-blocks.js'
import type { CalendarNotifyStore, StoredCalendarRule } from './calendar-notify-store.js'
import { REMINDERS_KIND_ID } from './calendar-rule-kinds.js'
import {
  overlayReminderChoices,
  type ReminderChoiceLook,
  type ReminderChoiceReview,
  type ReminderChoices,
} from './calendar-reminder-exceptions.js'
import type { CalendarReminderLedger, LedgerRow } from './calendar-reminder-ledger.js'
import {
  REMINDER_LATE_MS,
  eventKeyOf,
  isMuted,
  wantedReminders,
  type WantedReminder,
} from './calendar-reminder-plan.js'
import {
  listCalendarsChecked,
  owningSourceOf,
  readCalendarsChecked,
  type CalendarsCheckedReadDeps,
} from './calendars-checked-read.js'
import { messageOf } from './calendars-write-access.js'
import type { CalendarReminderLedgerBody, CalendarReminderState } from './record-kinds.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** An all-day event of today starts at a UTC midnight that can be more than a day behind. */
const WINDOW_BACK_MS = 2 * DAY_MS
const NEAR_AHEAD_MS = 3 * HOUR_MS
/** A reminder is at most 28 days before its event. */
const FAR_AHEAD_MS = 29 * DAY_MS
/** A reminder is handed over this long before its due time; the centre holds it until then. */
const FIRE_AHEAD_MS = MINUTE_MS

export const REMINDER_FIRE_EVERY_MS = 30_000
export const REMINDER_NEAR_SYNC_EVERY_MS: number = 2 * MINUTE_MS
export const REMINDER_FAR_SYNC_EVERY_MS: number = 30 * MINUTE_MS
const SYNC_AFTER_CHANGE_MS = 2_000

export type ReminderSyncScope = 'near' | 'far'

export interface ReminderSender {
  readonly raise: (input: NotificationRaiseInput) => Promise<NotificationRaiseOutput>
  readonly cancel: (input: NotificationCancelInput) => Promise<NotificationCancelOutput>
}

export interface ReminderEngineDeps {
  readonly rules: Pick<CalendarNotifyStore, 'read' | 'listAll'>
  readonly ledger: CalendarReminderLedger
  readonly choices: (calendarIds: readonly string[]) => Promise<ReminderChoices>
  /** Forgets the choices of single events that ended long ago; how many rows went. */
  readonly reviewChoices: (nowMs: number, look: ReminderChoiceLook) => Promise<ReminderChoiceReview>
  /** Every notification target as it is NOW, with the holders that could not answer. */
  readonly targets: () => Promise<NotificationTargetsRead>
  /** Everybody and whether they may see the calendars NOW. A read that failed throws. */
  readonly people: () => Promise<readonly CalendarPerson[]>
  readonly read: CalendarsCheckedReadDeps
  readonly send: ReminderSender
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly timeZone: () => string
  /** The colours that person sees the calendars in; it never throws. */
  readonly colorsOf: (userId: string) => Promise<CalendarColorOf>
}

/** A calendar event that was just written through the hub. */
export interface CalendarEventWritten {
  readonly calendarId: string
  readonly eventId?: string
}

type RaiseOutcome =
  | { readonly kind: 'raised'; readonly handedTo: readonly string[] }
  /** `handedTo` took it, `owed` did not yet. */
  | {
      readonly kind: 'partly'
      readonly handedTo: readonly string[]
      readonly owed: readonly DestinationMiss[]
    }
  | { readonly kind: 'retry'; readonly owed: readonly DestinationMiss[] }
  | { readonly kind: 'settled'; readonly state: CalendarReminderState; readonly reason: string }

const TARGET_GONE: readonly string[] = ['unknown-target', 'target-disabled']

/** The person chose where to be told, and none of those can be used: nobody else is told instead. */
const DESTINATIONS_GONE: RaiseOutcome = {
  kind: 'settled',
  state: 'skipped',
  reason: 'destinations-gone',
}

function isLive(state: CalendarReminderState): boolean {
  return state === 'planned' || state === 'raised'
}

/** Whether the send door holds, or already sent, a notification of this row. */
function isHandedOver({ state, handedTo }: CalendarReminderLedgerBody): boolean {
  return state === 'raised' || (state === 'planned' && (handedTo ?? []).length > 0)
}

/** Why the door may still take it for this destination later; `null` = it took it, or never will. */
function owedMiss(result: NotificationRaiseResult, targetId: string): DestinationMiss | null {
  if (result.status === 'failed') return { targetId, reason: 'not-stored', detail: result.error }
  if (result.status !== 'refused') return null
  const { reason } = result
  return reason === 'rate-limited' || reason === 'too-early' ? { targetId, reason } : null
}

function allNotStored(usable: UsableDestinations, detail: string): readonly DestinationMiss[] {
  return [
    ...usable.unchecked,
    ...usable.ready.map(
      (targetId): DestinationMiss => ({ targetId, reason: 'not-stored', detail }),
    ),
  ]
}

function outcomeOf(
  results: readonly NotificationRaiseResult[],
  usable: UsableDestinations,
): RaiseOutcome {
  const owed = [
    ...usable.unchecked,
    ...results.flatMap((result) => {
      const targetId = usable.ready[result.recipient]
      return targetId === undefined ? [] : (owedMiss(result, targetId) ?? [])
    }),
  ]
  const handedTo = results.flatMap((r) =>
    r.status === 'queued' || r.status === 'duplicate' ? (usable.ready[r.recipient] ?? []) : [],
  )
  if (handedTo.length > 0) {
    return owed.length === 0 ? { kind: 'raised', handedTo } : { kind: 'partly', handedTo, owed }
  }
  if (owed.length > 0) return { kind: 'retry', owed }
  const refused = results.flatMap((r) => (r.status === 'refused' ? [r.reason] : []))
  if (results.length === 0) return { kind: 'retry', owed: allNotStored(usable, 'no answer') }
  if (refused.includes('too-late')) {
    return { kind: 'settled', state: 'dropped-late', reason: 'too-late' }
  }
  if (refused.every((reason) => TARGET_GONE.includes(reason))) return DESTINATIONS_GONE
  return { kind: 'settled', state: 'blocked', reason: refused.join(',') }
}

/** Whose words, in which zone, and the moment they are read at. */
interface ReminderReading {
  readonly locale: Locale
  readonly timeZone: string
  readonly readAtMs: number
}

/** The day of the event in words, when it is near (planning#1740). */
function nearDay(
  { allDay, startMs }: CalendarReminderLedgerBody,
  { locale, timeZone, readAtMs }: ReminderReading,
): ComingDay | null {
  // An all-day event is a calendar date, the same everywhere; today is a date of the hub's zone.
  const day = calendarDate(startMs, allDay ? 'UTC' : timeZone)
  return comingDay(locale, day, calendarDate(readAtMs, timeZone))
}

function whenText(body: CalendarReminderLedgerBody, reading: ReminderReading): string {
  const { locale, timeZone } = reading
  const near = nearDay(body, reading)
  if (near !== null) {
    if (body.allDay) return near.heading
    const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone })
    return `${near.heading}, ${clock.format(body.startMs)}`
  }
  if (body.allDay) {
    // An all-day event is a calendar date, the same everywhere.
    return new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(body.startMs)
  }
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(body.startMs)
}

function bodyText(body: CalendarReminderLedgerBody, reading: ReminderReading): string {
  const when = whenText(body, reading)
  return body.location !== undefined && body.location.trim() !== ''
    ? `${when} · ${body.location}`
    : when
}

/** The notification of one reminder, from the copy frozen in its row. */
export function reminderNotification(
  key: string,
  body: CalendarReminderLedgerBody,
  recipients: readonly NotificationSendRecipient[],
  nowMs: number,
  timeZone: string,
  colorOf: CalendarColorOf,
): NotificationRaiseInput {
  const title = body.title.trim() === '' ? 'Calendar' : body.title.slice(0, 200)
  // Handed over ahead, it is held until it is due: the day it is read on is that one, not today.
  const reading = { timeZone, readAtMs: Math.max(body.dueMs, nowMs) }
  return {
    occurrenceKey: key,
    recipients: [...recipients],
    title,
    body: bodyText(body, { ...reading, locale: DEFAULT_LOCALE }),
    translations: Object.fromEntries(
      SUPPORTED_LOCALES.map((locale) => {
        const blocks = reminderBlocks(body, title, { ...reading, locale, colorOf })
        const words = { title, body: bodyText(body, { ...reading, locale }) }
        return [locale, blocks === undefined ? words : { ...words, blocks }]
      }),
    ),
    category: 'home',
    // Its day, its hours and its place: all of it is drawn.
    bodyRepeatsContent: true,
    open: { app: OPEN_APP_CALENDAR, target: `event:${body.eventId}` },
    ...(body.dueMs > nowMs ? { notBefore: body.dueMs } : {}),
    notAfter: body.dueMs + REMINDER_LATE_MS,
  }
}

/** The reminder drawn: its day, and the event with its hours in the calendar's colour. */
function reminderBlocks(
  body: CalendarReminderLedgerBody,
  title: string,
  drawing: DayDrawing & ReminderReading,
): NotificationBlocks | undefined {
  const heading =
    nearDay(body, drawing)?.heading ??
    new Intl.DateTimeFormat(drawing.locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      // An all-day event is a calendar date, the same everywhere.
      timeZone: body.allDay ? 'UTC' : drawing.timeZone,
    }).format(body.startMs)
  const brief = bodyText(body, drawing)
  return calendarDayBlocks([{ heading, events: [{ ...body, title, brief }] }], drawing)
}

function rowOf(wanted: WantedReminder, nowMs: number): CalendarReminderLedgerBody {
  return {
    userId: wanted.userId,
    calendarId: wanted.calendarId,
    eventId: wanted.eventId,
    eventKey: wanted.eventKey,
    occurrenceStartMs: wanted.occurrenceStartMs,
    ...(wanted.minutesBefore !== undefined ? { minutesBefore: wanted.minutesBefore } : {}),
    dueMs: wanted.dueMs,
    state: 'planned',
    title: wanted.title,
    startMs: wanted.startMs,
    endMs: wanted.endMs,
    allDay: wanted.allDay,
    ...(wanted.location !== undefined ? { location: wanted.location } : {}),
    absentReads: 0,
    updatedAt: nowMs,
  }
}

function sameCopy(row: CalendarReminderLedgerBody, wanted: WantedReminder): boolean {
  return (
    row.dueMs === wanted.dueMs &&
    row.title === wanted.title &&
    row.startMs === wanted.startMs &&
    row.endMs === wanted.endMs &&
    row.eventId === wanted.eventId &&
    row.location === wanted.location &&
    row.absentReads === 0
  )
}

/** What the plan pass writes over a row for a wanted reminder: nothing, a new plan, a new copy. */
function planWrite(
  row: CalendarReminderLedgerBody | null,
  wanted: WantedReminder,
): 'new' | 'copy' | null {
  if (row === null) return 'new'
  if (isHandedOver(row)) return null
  if (row.state === 'planned') return sameCopy(row, wanted) ? null : 'copy'
  // Cancelled before it was ever handed over, and asked for again.
  if (row.state === 'cancelled' && row.reason !== 'cancelled-after-raise') return 'new'
  return null
}

function occurrenceId(calendarId: string, eventKey: string, startMs: number): string {
  return [calendarId, eventKey, String(startMs)].join('\u0000')
}

interface Owed {
  readonly owed: readonly DestinationMiss[]
  /** Those that are not used at all: said once, and named again when the reminder is given up. */
  readonly leftOut: readonly DestinationMiss[]
}

export class CalendarReminderEngine {
  private syncing: Promise<void> | null = null
  private syncAgain = false
  private firing = false
  private timers: ReturnType<typeof setInterval>[] = []
  private pendingSync: ReturnType<typeof setTimeout> | null = null
  /** Events written through the hub since the last sync: one complete read confirms them gone. */
  private written = new Set<string>()
  /** Key -> the destinations a planned reminder still waits for, and why. */
  private readonly owed = new Map<string, Owed>()

  constructor(private readonly deps: ReminderEngineDeps) {}

  start(): void {
    if (this.timers.length > 0) return
    this.timers = [
      setInterval(() => void this.fire(), REMINDER_FIRE_EVERY_MS),
      setInterval(() => void this.sync('near'), REMINDER_NEAR_SYNC_EVERY_MS),
      setInterval(() => void this.sync('far'), REMINDER_FAR_SYNC_EVERY_MS),
    ]
    // The passes never keep a stopping process alive.
    for (const timer of this.timers) timer.unref()
    this.requestSync()
  }

  stop(): void {
    for (const timer of this.timers) clearInterval(timer)
    this.timers = []
    if (this.pendingSync !== null) clearTimeout(this.pendingSync)
    this.pendingSync = null
  }

  /** A rule or an event changed: plan again soon, over the whole horizon. */
  requestSync(change?: CalendarEventWritten): void {
    if (change?.eventId !== undefined) {
      this.written = new Set(this.written).add(`${change.calendarId}\u0000${change.eventId}`)
    }
    if (this.pendingSync !== null) return
    this.pendingSync = setTimeout(() => {
      this.pendingSync = null
      void this.sync('far').then(() => this.fire())
    }, SYNC_AFTER_CHANGE_MS)
    this.pendingSync.unref()
  }

  /** One pass at a time; a pass asked for while one runs is run once after it. */
  async sync(scope: ReminderSyncScope): Promise<void> {
    if (this.syncing !== null) {
      this.syncAgain = true
      return this.syncing
    }
    this.syncing = (async (): Promise<void> => {
      try {
        await this.syncOnce(scope)
        while (this.syncAgain) {
          this.syncAgain = false
          await this.syncOnce('far')
        }
      } catch (err: unknown) {
        this.deps.logger.warn('calendar reminder plan not updated; the stored plan stands', {
          meta: { scope, error: messageOf(err) },
        })
      } finally {
        this.syncing = null
        this.syncAgain = false
      }
    })()
    return this.syncing
  }

  private async syncOnce(scope: ReminderSyncScope): Promise<void> {
    const { deps } = this
    const now = deps.now()
    const window = {
      startMs: now - WINDOW_BACK_MS,
      endMs: now + (scope === 'near' ? NEAR_AHEAD_MS : FAR_AHEAD_MS),
    }
    // Any of these reads failing ends the pass with the plan untouched (the caller logs it).
    const stored = await deps.rules.listAll()
    const rows = await deps.ledger.dueSince(now - REMINDER_LATE_MS)
    const unreadableUsers = new Set(stored.unreadable)
    if (stored.unreadable.length > 0) {
      deps.logger.warn('calendar reminder rules that cannot be read; their plan is left as it is', {
        meta: { count: stored.unreadable.length },
      })
    }
    const ruleOf = new Map(stored.rules.map((rule) => [rule.userId, rule.settings]))
    const followed = [
      ...new Set(
        stored.rules.flatMap((rule) =>
          rule.settings.remindersEnabled
            ? Object.entries(rule.settings.followed)
                .filter(([, f]) => f.enabled)
                .map(([calendarId]) => calendarId)
            : [],
        ),
      ),
    ]
    const live = rows.filter((row) => isLive(row.body.state))
    if (followed.length === 0 && live.length === 0) return

    const written = this.written
    this.written = new Set()
    let events: readonly CalendarEvent[] = []
    const incomplete = new Set<string>()
    if (followed.length > 0) {
      const read = await readCalendarsChecked(deps.read, { ...window, calendarIds: followed })
      events = overlayReminderChoices(read.events, await deps.choices(followed))
      for (const unread of read.unread) incomplete.add(unread.calendarId)
      // A calendar with no source right now is unknown.
      const sources = deps.read.sources()
      const unreadSources = new Set<string>()
      for (const calendarId of followed) {
        const source = owningSourceOf(calendarId, sources)
        if (source === null) incomplete.add(calendarId)
        else if (incomplete.has(calendarId)) unreadSources.add(source.id)
      }
      // The sources are asked what they list ONLY when a calendar could not be read, and only
      // the ones that own it. A calendar a source that answered no longer lists has no events
      // (it goes after two reads); one it still lists, or whose source did not answer, is unknown.
      if (unreadSources.size > 0) {
        const listing = await listCalendarsChecked(deps.read, { sourceIds: [...unreadSources] })
        const listed = new Set(listing.calendars.map((c) => c.id))
        for (const calendarId of [...incomplete]) {
          const source = owningSourceOf(calendarId, sources)
          if (source === null || listed.has(calendarId)) continue
          if (!listing.unanswered.includes(source.id)) incomplete.delete(calendarId)
        }
      }
    }

    const wanted = wantedReminders(events, stored.rules, deps.timeZone()).filter(
      (w) => w.dueMs > now - REMINDER_LATE_MS,
    )
    const wantedKeys = new Set(wanted.map((w) => w.key))
    const byKey = new Map(rows.map((row) => [row.key, row.body]))
    let planned = 0
    for (const w of wanted) {
      // A row due before this pass's horizon is not in `rows`: an all-day reminder already
      // handed over must stay so when the person moves their all-day time afterwards.
      const known = byKey.get(w.key)
      let row = known ?? (await deps.ledger.get(w.key))
      if (planWrite(row, w) === null) continue
      // About to rewrite a row read BEFORE the calendars were: read it again, so a hand-over
      // that ran meanwhile is not planned a second time.
      if (known !== undefined) row = await deps.ledger.get(w.key)
      const write = planWrite(row, w)
      if (write === null) continue
      await deps.ledger.put(w.key, rowOf(w, now))
      if (write === 'new') planned += 1
    }

    const present = new Set(events.map((e) => occurrenceId(e.calendarId, eventKeyOf(e), e.startMs)))
    let cancelled = 0
    for (const stale of live) {
      if (wantedKeys.has(stale.key) || unreadableUsers.has(stale.body.userId)) continue
      const reason = this.goneReason(stale.body, ruleOf.get(stale.body.userId), {
        present,
        incomplete,
        window,
        written,
      })
      if (reason === null) continue
      // The row as it is NOW: it was read before the calendars were, and a hand-over may have
      // run since. Cancelling the old copy would leave the notification at the send door.
      const body = await deps.ledger.get(stale.key)
      if (body === null || !isLive(body.state)) continue
      const row: LedgerRow = { key: stale.key, body }
      if (reason === 'absent-once') {
        await deps.ledger.put(row.key, { ...row.body, absentReads: 1, updatedAt: now })
        continue
      }
      await this.cancel(row, reason, now)
      cancelled += 1
    }
    if (scope === 'far') await this.reviewChoices(now, events, followed, incomplete)
    if (planned > 0 || cancelled > 0) {
      deps.logger.info('calendar reminder plan updated', {
        meta: { scope, planned, cancelled, unreadCalendars: incomplete.size },
      })
    }
  }

  /**
   * Brings the kept reminder choices in line with what this pass read: the end of a single event
   * follows the event, and a choice goes only when its calendar was read completely, the event is
   * not in it and its last known end is long past. A calendar this pass did not read (nobody
   * follows it, reminders are off, its source did not answer) says nothing. A failure changes
   * nothing.
   */
  private async reviewChoices(
    now: number,
    events: readonly CalendarEvent[],
    followed: readonly string[],
    incomplete: ReadonlySet<string>,
  ): Promise<void> {
    const answered = new Set(followed.filter((calendarId) => !incomplete.has(calendarId)))
    const byOwnId = new Map<string, CalendarEvent[]>()
    const seriesIds = new Set<string>()
    for (const event of events) {
      const own = `${event.calendarId}\u0000${event.id}`
      byOwnId.set(own, [...(byOwnId.get(own) ?? []), event])
      if (event.seriesId !== undefined) seriesIds.add(`${event.calendarId}\u0000${event.seriesId}`)
    }
    const look: ReminderChoiceLook = (calendarId, eventId) => {
      if (!answered.has(calendarId)) return { kind: 'unread' }
      const key = `${calendarId}\u0000${eventId}`
      const own = byOwnId.get(key) ?? []
      const [only] = own
      // Several events under one id, or an id other events name as their series: a series.
      if (own.length === 1 && only !== undefined && !seriesIds.has(key)) {
        return { kind: 'present', endMs: only.seriesId === undefined ? only.endMs : null }
      }
      if (own.length > 0 || seriesIds.has(key)) return { kind: 'present', endMs: null }
      return { kind: 'absent' }
    }
    try {
      const done = await this.deps.reviewChoices(now, look)
      if (done.pruned > 0 || done.refreshed > 0) {
        this.deps.logger.info('calendar reminder choices brought in line with the calendars', {
          meta: { forgotten: done.pruned, refreshed: done.refreshed },
        })
      }
    } catch (err: unknown) {
      this.deps.logger.warn('calendar reminder choices not reviewed this pass', {
        meta: { error: messageOf(err) },
      })
    }
  }

  /** Why a row nobody asks for any more goes, `absent-once` for a first miss, `null` to keep it. */
  private goneReason(
    row: CalendarReminderLedgerBody,
    rule: MyCalendarNotifications | undefined,
    seen: {
      readonly present: ReadonlySet<string>
      readonly incomplete: ReadonlySet<string>
      readonly window: { readonly startMs: number; readonly endMs: number }
      readonly written: ReadonlySet<string>
    },
  ): string | null {
    // No stored rule is a person who follows nothing.
    if (rule === undefined || !rule.remindersEnabled) return 'reminders-off'
    if (rule.followed[row.calendarId]?.enabled !== true) return 'not-followed'
    if (seen.incomplete.has(row.calendarId)) return null
    if (seen.present.has(occurrenceId(row.calendarId, row.eventKey, row.occurrenceStartMs))) {
      return 'no-longer-asked'
    }
    if (row.occurrenceStartMs < seen.window.startMs || row.occurrenceStartMs >= seen.window.endMs) {
      return null
    }
    const writtenHere =
      seen.written.has(`${row.calendarId}\u0000${row.eventId}`) ||
      seen.written.has(`${row.calendarId}\u0000${row.eventKey}`)
    return row.absentReads >= 1 || writtenHere ? 'event-gone' : 'absent-once'
  }

  /**
   * `plannable` is for a row cancelled BEFORE its hand-over had answered: when the send door
   * confirms it called the notification back, nothing was sent and the row keeps its own reason,
   * so the reminder can be planned again. Anything else at the door (already sent, being sent,
   * no answer) spends the key: a second plan could mean a second notification.
   */
  private async cancel(
    row: LedgerRow,
    reason: string,
    now: number,
    plannable = false,
  ): Promise<void> {
    const { deps } = this
    let state = 'not handed over'
    const handedOver = isHandedOver(row.body)
    const missed = this.missedMeta(row.key)
    this.owed.delete(row.key)
    if (handedOver) {
      try {
        const out = await deps.send.cancel({ occurrenceKeys: [row.key] })
        state = out.results[0]?.status ?? 'not-found'
      } catch (err: unknown) {
        state = `cancel failed: ${messageOf(err)}`
      }
    }
    await deps.ledger.put(row.key, {
      ...row.body,
      state: 'cancelled',
      reason:
        handedOver && !(plannable && state === 'cancelled') ? 'cancelled-after-raise' : reason,
      updatedAt: now,
    })
    deps.logger.info('calendar reminder cancelled', {
      meta: { key: row.key, userId: row.body.userId, reason, notification: state, ...missed },
    })
  }

  /** Hands over every planned reminder that is due. Never overlaps itself. */
  async fire(): Promise<void> {
    if (this.firing) return
    this.firing = true
    try {
      const { deps } = this
      const now = deps.now()
      const due = await deps.ledger.plannedDueBy(now + FIRE_AHEAD_MS)
      // One read for the whole pass, and only when something is due.
      let people: Promise<readonly CalendarPerson[]> | null = null
      const readPeople = (): Promise<readonly CalendarPerson[]> => (people ??= deps.people())
      for (const row of due) await this.fireOne(row, now, readPeople)
    } catch (err: unknown) {
      this.deps.logger.warn('calendar reminders not handed over this pass; they stay planned', {
        meta: { error: messageOf(err) },
      })
    } finally {
      this.firing = false
    }
  }

  /** A row some destinations already took is `raised` however it ends, so it can be called back. */
  private async settle(
    row: LedgerRow,
    state: CalendarReminderState,
    reason: string | undefined,
    now: number,
  ): Promise<void> {
    this.owed.delete(row.key)
    await this.deps.ledger.put(row.key, {
      ...row.body,
      state: isHandedOver(row.body) ? 'raised' : state,
      ...(reason !== undefined ? { reason } : {}),
      updatedAt: now,
    })
  }

  /** Notes who a planned reminder still waits for; said again only when that changes. */
  private keepOwed(row: LedgerRow, owed: Owed): void {
    const known = this.owed.get(row.key)
    this.owed.set(row.key, owed)
    if (known !== undefined && sameMisses(known.owed, owed.owed)) return
    this.deps.logger.warn('calendar reminder not handed over yet; it stays planned', {
      meta: { key: row.key, userId: row.body.userId, owed: owed.owed },
    })
  }

  /** Who a reminder that was owed never reached, each with its own reason; for the last line. */
  private missedMeta(key: string): { readonly missed?: readonly DestinationMiss[] } {
    const known = this.owed.get(key)
    return known === undefined ? {} : { missed: [...known.owed, ...known.leftOut] }
  }

  private logNoLongerOwed(row: LedgerRow, handedTo: readonly string[]): void {
    const waited = this.owed.get(row.key)?.owed.map((miss) => miss.targetId) ?? []
    const targetIds = handedTo.filter((id) => waited.includes(id))
    if (targetIds.length === 0) return
    this.deps.logger.info('calendar reminder handed over to a destination it was owed to', {
      meta: { key: row.key, userId: row.body.userId, targetIds },
    })
  }

  /**
   * Why nothing may be sent to this person: `wait` when their access cannot be read now, so the
   * reminder stays planned until it is too late for it; else the reason it is skipped.
   */
  private async withoutAccess(
    userId: string,
    readPeople: () => Promise<readonly CalendarPerson[]>,
    meta: Readonly<Record<string, unknown>>,
  ): Promise<'wait' | 'owner-gone' | 'owner-disabled' | 'calendars-not-allowed' | null> {
    let error = 'the features of people cannot be read'
    try {
      const access = calendarAccessOf(await readPeople(), userId)
      if (access === 'allowed') return null
      if (access === 'gone') return 'owner-gone'
      if (access === 'disabled') return 'owner-disabled'
      if (access === 'not-allowed') return 'calendars-not-allowed'
    } catch (err: unknown) {
      error = messageOf(err)
    }
    this.deps.logger.warn(
      'calendar reminder not handed over yet: the access of its person cannot be read',
      { meta: { ...meta, error } },
    )
    return 'wait'
  }

  private async fireOne(
    due: LedgerRow,
    now: number,
    readPeople: () => Promise<readonly CalendarPerson[]>,
  ): Promise<void> {
    const { deps } = this
    // The row as it is NOW: a plan pass may have cancelled or rewritten it since it was listed.
    const current = await deps.ledger.get(due.key)
    if (current === null || current.state !== 'planned') return
    const row: LedgerRow = { key: due.key, body: current }
    const meta = { key: row.key, userId: row.body.userId }
    const handedTo = row.body.handedTo ?? []
    if (now > row.body.dueMs + REMINDER_LATE_MS) {
      const missed = this.missedMeta(row.key)
      await this.settle(row, 'dropped-late', 'due-passed', now)
      deps.logger.warn('calendar reminder dropped: its time passed while it could not be sent', {
        meta: {
          ...meta,
          lateMs: now - row.body.dueMs,
          handedTo,
          ...missed,
        },
      })
      return
    }
    const barred = await this.withoutAccess(row.body.userId, readPeople, meta)
    if (barred === 'wait') return
    if (barred !== null) {
      const missed = this.missedMeta(row.key)
      await this.settle(row, 'skipped', barred, now)
      deps.logger.info('calendar reminder not sent', {
        meta: { ...meta, reason: barred, ...missed },
      })
      return
    }
    // The rule as it is NOW. One that cannot be read is not an empty choice: nothing is sent and
    // the row stays planned, so the next pass asks again until the reminder is too late.
    let rule: StoredCalendarRule
    try {
      rule = await deps.rules.read(row.body.userId)
    } catch (err: unknown) {
      deps.logger.warn('calendar reminder rule not readable at send time; it stays planned', {
        meta: { ...meta, error: messageOf(err) },
      })
      return
    }
    const { settings } = rule
    const skip = !settings.remindersEnabled
      ? 'reminders-off'
      : settings.followed[row.body.calendarId]?.enabled !== true
        ? 'not-followed'
        : // The quiet hours are judged for the moment the reminder is FOR: it is handed over a
          // little earlier, and a reminder due at the first quiet minute must not slip out.
          isMuted(settings, row.body.dueMs)
          ? 'muted'
          : settings.destinationIds.length === 0
            ? 'no-destination'
            : null
    if (skip !== null) {
      const missed = this.missedMeta(row.key)
      await this.settle(row, 'skipped', skip, now)
      deps.logger.info('calendar reminder not sent', { meta: { ...meta, reason: skip, ...missed } })
      return
    }
    // Read again: the people of this pass were read before the reminders handed over ahead of it.
    const isAdmin = async (userId: string): Promise<boolean> =>
      (await deps.people()).some((person) => person.id === userId && person.isAdmin)
    const usable = await usableDestinations(
      { targets: deps.targets, isAdmin },
      row.body.userId,
      settings.destinationIds.filter((id) => !handedTo.includes(id)),
    )
    const { outcome, gone } = await this.raise(row, usable, now, rule.delivery)
    const leftOut = [...usable.leftOut, ...gone]
    const knownOut = this.owed.get(row.key)?.leftOut ?? []
    logLeftOut(deps.logger, 'calendar reminder', { meta }, leftOut, knownOut)
    if (outcome.kind === 'raised' || outcome.kind === 'partly') {
      // The row as it is AFTER the hand-over: a plan pass may have cancelled it while the send
      // door was answering. Writing `raised` over that would leave a notification for an event
      // that is gone, and nobody would call it back. Called back for certain, the row keeps the
      // reason it was cancelled for: switched back on, the reminder is planned again.
      const after = await deps.ledger.get(row.key)
      if (after === null || after.state === 'planned') {
        this.logNoLongerOwed(row, outcome.handedTo)
        if (outcome.kind === 'raised') {
          await this.settle(row, 'raised', undefined, now)
          return
        }
        const taken = [...handedTo, ...outcome.handedTo]
        await deps.ledger.put(row.key, { ...row.body, handedTo: taken, updatedAt: now })
        this.keepOwed(row, { owed: outcome.owed, leftOut })
        return
      }
      await this.cancel(
        { key: row.key, body: { ...after, state: 'raised' } },
        after.reason ?? after.state,
        now,
        true,
      )
      return
    }
    if (outcome.kind === 'retry') {
      this.keepOwed(row, { owed: outcome.owed, leftOut })
      return
    }
    await this.settle(row, outcome.state, outcome.reason, now)
    const line = { meta: { ...meta, state: outcome.state, reason: outcome.reason } }
    if (outcome.state === 'blocked') deps.logger.error('calendar reminder refused', line)
    else deps.logger.warn('calendar reminder not sent', line)
  }

  /** `gone`: the destinations the send door refused for good. */
  private async raise(
    row: LedgerRow,
    usable: UsableDestinations,
    now: number,
    delivery: RuleDelivery | undefined,
  ): Promise<{ readonly outcome: RaiseOutcome; readonly gone: readonly DestinationMiss[] }> {
    const { deps } = this
    if (usable.ready.length === 0) {
      const nobody = usable.unchecked.length === 0
      return {
        outcome: nobody ? DESTINATIONS_GONE : { kind: 'retry', owed: usable.unchecked },
        gone: [],
      }
    }
    const recipients = usable.ready.map((targetId) => ({ kind: 'target' as const, targetId }))
    try {
      const colorOf = await deps.colorsOf(row.body.userId)
      const out = await raiseDrawn(
        deps.send.raise,
        {
          ...reminderNotification(row.key, row.body, recipients, now, deps.timeZone(), colorOf),
          ...keepInFrontField(keepInFrontMinOf(REMINDERS_KIND_ID, delivery?.keepInFrontMin)),
        },
        (refusal) =>
          deps.logger.warn('calendar reminder sent without its drawing', {
            meta: { key: row.key, userId: row.body.userId, refusal },
          }),
      )
      const gone = out.results.flatMap((r): readonly DestinationMiss[] => {
        const targetId = usable.ready[r.recipient]
        return targetId !== undefined && r.status === 'refused' && TARGET_GONE.includes(r.reason)
          ? [{ targetId, reason: refusalReason(r.reason) }]
          : []
      })
      return { outcome: outcomeOf(out.results, usable), gone }
    } catch (err: unknown) {
      return {
        outcome: { kind: 'retry', owed: allNotStored(usable, messageOf(err)) },
        gone: [],
      }
    }
  }
}
