/**
 * Google Calendar API → calendar-source mapping (aggregates N Google brokers).
 */
import type {
  CalendarCreateEventInput,
  CalendarDeleteEventInput,
  CalendarEvent,
  CalendarEventDraft,
  CalendarGetEventInput,
  CalendarGetEventResult,
  CalendarInfo,
  CalendarListEventsCheckedResult,
  CalendarListEventsInput,
  CalendarMoveLoss,
  CalendarReminder,
  CalendarSourceMoveInput,
  CalendarUnread,
  CalendarSourceMoveRefusalReason,
  CalendarSourceMoveResult,
  CalendarUpdateEventInput,
  CalendarWriteOp,
  CalendarWriteResult,
  ICalendarSourceProvider,
  IScopedLogger,
} from '@dominevo/types'
import { CALENDAR_REMINDER_MAX_MINUTES, CALENDAR_REMINDERS_MAX } from '@dominevo/types'
import { z } from 'zod'
import { parseStampedCalendarId, stampCalendarId } from './google-broker-registry.js'
import { GOOGLE_CALENDAR_API } from './google-types.js'

export interface GoogleCalendarApi {
  readonly listCalendars: () => Promise<readonly GoogleCalendarListEntry[]>
  readonly listEvents: (input: {
    readonly calendarId: string
    readonly timeMin: string
    readonly timeMax: string
  }) => Promise<readonly GoogleEventEntry[]>
  /** `events.insert`. */
  readonly insertEvent: (input: {
    readonly calendarId: string
    readonly body: GoogleEventBody
  }) => Promise<GoogleEventEntry>
  /** `events.patch`: a `null` field is cleared. */
  readonly patchEvent: (input: {
    readonly calendarId: string
    readonly eventId: string
    readonly body: GoogleEventBody
  }) => Promise<GoogleEventEntry>
  /** `events.delete`. */
  readonly deleteEvent: (input: {
    readonly calendarId: string
    readonly eventId: string
  }) => Promise<void>
  /** `events.get`. */
  readonly getEvent: (input: {
    readonly calendarId: string
    readonly eventId: string
  }) => Promise<GoogleEventEntry>
  /**
   * `events.move`: changes the event's calendar AND its organizer to the destination, guests are
   * not told (`sendUpdates=none`). Only an event of type `default` moves.
   */
  readonly moveEvent: (input: {
    readonly calendarId: string
    readonly eventId: string
    readonly destinationCalendarId: string
  }) => Promise<GoogleEventEntry>
}

/** The Calendar API's own failure, with the HTTP status a caller maps to a typed refusal. */
export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The Google error reason of the parsed body (`forbiddenForNonOrganizer`), when it had one. */
    readonly reason?: string,
  ) {
    super(message)
  }
}

/** A `null` member clears it, so a patch can turn a timed event into an all-day one and back. */
export interface GoogleEventTime {
  readonly date?: string | null
  readonly dateTime?: string | null
  readonly timeZone?: string
}

export interface GoogleEventBody {
  readonly summary: string
  readonly description: string | null
  readonly location: string | null
  readonly start: GoogleEventTime
  readonly end: GoogleEventTime
  /** Absent leaves the event's reminders as they are. */
  readonly reminders?: GoogleEventReminders
}

export interface GoogleReminderOverride {
  readonly method: string
  readonly minutes: number
}

export interface GoogleEventReminders {
  readonly useDefault: boolean
  readonly overrides?: readonly GoogleReminderOverride[]
}

const GoogleCalendarListEntrySchema = z.object({
  id: z.string(),
  summary: z.string(),
  selected: z.boolean().optional(),
  accessRole: z.string().optional(),
})
export type GoogleCalendarListEntry = z.infer<typeof GoogleCalendarListEntrySchema>

const GoogleEventInstantSchema = z.object({
  date: z.string().optional(),
  dateTime: z.string().optional(),
})

const GoogleEventEntrySchema = z.object({
  id: z.string(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: GoogleEventInstantSchema.optional(),
  end: GoogleEventInstantSchema.optional(),
  /** On an instance of a recurring event: the id of the recurring event it belongs to. */
  recurringEventId: z.string().optional(),
  /** On the recurring event itself (never on an instance). */
  recurrence: z.array(z.string()).optional(),
  /** `default` for a regular event; birthday, focusTime, fromGmail, outOfOffice, workingLocation otherwise. */
  eventType: z.string().optional(),
  attendees: z.array(z.object({ self: z.boolean().optional() })).optional(),
  reminders: z
    .object({
      useDefault: z.boolean().optional(),
      overrides: z
        .array(z.object({ method: z.string().optional(), minutes: z.number().optional() }))
        .optional(),
    })
    .optional(),
  attachments: z.array(z.unknown()).optional(),
  conferenceData: z.unknown().optional(),
  hangoutLink: z.string().optional(),
  /** `default`, `public`, `private` or `confidential`. */
  visibility: z.string().optional(),
  /** `opaque` (busy, the default) or `transparent` (free). */
  transparency: z.string().optional(),
  colorId: z.string().optional(),
})
export type GoogleEventEntry = z.infer<typeof GoogleEventEntrySchema>

/** `{ items: [...] }` of a Google list answer; an item that does not parse is dropped. */
function parseItems<T>(raw: unknown, schema: z.ZodType<T>): readonly T[] {
  const items = z.object({ items: z.array(z.unknown()).optional() }).parse(raw).items ?? []
  return items.flatMap((item) => {
    const parsed = schema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

export interface GoogleCalendarAccountView {
  readonly brokerId: string
  readonly connected: boolean
  /**
   * Whether the grant on this account allows event writes (`grantsCalendarWrite` of the scopes
   * Google granted). An account connected with the read-only scope is false until it is
   * reconnected, so it never looks writable.
   */
  readonly canWriteEvents: boolean
  readonly api: GoogleCalendarApi
}

export interface GoogleCalendarSourceDeps {
  readonly logger: IScopedLogger
  readonly accounts: () => readonly GoogleCalendarAccountView[]
  /**
   * The stamped ids (`brokerId:googleCalendarId`) ONE broker imports, each mapped to the id of
   * the calendar record that imports it: a value of that broker, never of the addon. Empty =
   * import none.
   */
  readonly selectedCalendarIds: (brokerId: string) => ReadonlyMap<string, string>
  /**
   * The name each selected calendar of ONE broker is listed under while the account cannot be
   * asked (stamped id → name): what the record last remembered, else the record's own name. A
   * name that is an address, and a missing one, read as a neutral name on the row.
   */
  readonly knownCalendarNames?: (brokerId: string) => ReadonlyMap<string, string>
  /** Keep the name Google gave a calendar, after a good read, so it outlives a restart. */
  readonly rememberCalendarName?: (instanceId: string, name: string) => Promise<void>
  /** The IANA zone timed events are written in (the hub's); injectable for a spec. */
  readonly timeZone?: () => string
}

/** What an operator reads on a calendar that is listed but unreadable: no address, host or provider error. */
const SIGN_IN_REQUIRED_DETAIL = "This calendar's Google account needs a new sign-in."
const UNREACHABLE_DETAIL = 'Google Calendar did not answer; it is asked again on the next read.'

/** What a blocked calendar is called when no name that is safe to show is known. */
const NEUTRAL_CALENDAR_NAME = 'Google calendar'

/**
 * A primary calendar's summary is normally the account address, which must not reach every user
 * who can list calendars while the account is unreadable.
 */
export function looksLikeAddress(name: string): boolean {
  return /^[^\s@]+@[^\s@]+$/.test(name.trim())
}

const RECONNECT_HINT = 'Sign out and Sign in again'
const WRITE_ROLES: ReadonlySet<string> = new Set(['writer', 'owner'])
const ALL_WRITES: readonly CalendarWriteOp[] = ['create', 'update', 'delete']

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** The fields of a draft the Calendar API body is built from (a create and an update share them). */
export type GoogleEventFields = Pick<
  CalendarEventDraft,
  'title' | 'startMs' | 'endMs' | 'allDay' | 'description' | 'location'
>

/** A draft as the Calendar API body: all-day = `date` (end exclusive), timed = `dateTime` + zone. */
export function googleEventBody(draft: GoogleEventFields, timeZone: string): GoogleEventBody {
  const times =
    draft.allDay === true
      ? {
          start: { date: isoDate(draft.startMs), dateTime: null },
          end: { date: isoDate(draft.endMs), dateTime: null },
        }
      : {
          start: { dateTime: new Date(draft.startMs).toISOString(), timeZone, date: null },
          end: { dateTime: new Date(draft.endMs).toISOString(), timeZone, date: null },
        }
  return {
    summary: draft.title,
    description: draft.description ?? null,
    location: draft.location ?? null,
    ...times,
  }
}

export function parseGoogleInstant(value: string): number | null {
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

const POPUP = 'popup'

function completeOverrides(ev: GoogleEventEntry): readonly GoogleReminderOverride[] {
  return (ev.reminders?.overrides ?? []).flatMap((o) =>
    o.method !== undefined && o.minutes !== undefined
      ? [{ method: o.method, minutes: o.minutes }]
      : [],
  )
}

/**
 * The event's OWN reminders that reach a phone: its popup overrides. Absent when the event follows
 * the calendar's default. An event whose only overrides are e-mails has none of ours: `[]`.
 */
export function googlePopupReminders(
  ev: GoogleEventEntry,
): readonly CalendarReminder[] | undefined {
  if (ev.reminders === undefined || ev.reminders.useDefault !== false) return undefined
  const minutes = completeOverrides(ev)
    .filter((o) => o.method === POPUP)
    .map((o) => Math.round(o.minutes))
    .filter((m) => m >= 0 && m <= CALENDAR_REMINDER_MAX_MINUTES)
  return [...new Set(minutes)]
    .toSorted((a, b) => a - b)
    .slice(0, CALENDAR_REMINDERS_MAX)
    .map((minutesBefore) => ({ minutesBefore }))
}

/**
 * The reminders block of a write: the popups asked for, next to every other override the event
 * already has (an e-mail reminder is the person's own and is never touched).
 */
export function googleRemindersBody(
  reminders: readonly CalendarReminder[],
  existing: GoogleEventEntry | null,
): GoogleEventReminders {
  const others =
    existing === null ? [] : completeOverrides(existing).filter((o) => o.method !== POPUP)
  return {
    useDefault: false,
    overrides: [...others, ...reminders.map((r) => ({ method: POPUP, minutes: r.minutesBefore }))],
  }
}

/** All-day Google `date` is YYYY-MM-DD (exclusive end). */
export function mapGoogleEvent(calendarId: string, ev: GoogleEventEntry): CalendarEvent | null {
  const startDate = ev.start?.date
  const endDate = ev.end?.date
  const startDt = ev.start?.dateTime
  const endDt = ev.end?.dateTime
  let startMs: number | null = null
  let endMs: number | null = null
  let allDay = false
  if (startDate !== undefined && endDate !== undefined) {
    startMs = Date.parse(`${startDate}T00:00:00.000Z`)
    endMs = Date.parse(`${endDate}T00:00:00.000Z`)
    allDay = true
  } else if (startDt !== undefined && endDt !== undefined) {
    startMs = parseGoogleInstant(startDt)
    endMs = parseGoogleInstant(endDt)
  }
  if (startMs === null || endMs === null || !Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return null
  }
  return {
    id: ev.id,
    calendarId,
    title: ev.summary ?? '(untitled)',
    startMs,
    endMs,
    allDay,
    ...(ev.description !== undefined ? { description: ev.description } : {}),
    ...(ev.location !== undefined ? { location: ev.location } : {}),
    ...seriesOf(ev),
    ...remindersOf(ev),
  }
}

function remindersOf(ev: GoogleEventEntry): { readonly reminders?: CalendarReminder[] } {
  const reminders = googlePopupReminders(ev)
  return reminders === undefined ? {} : { reminders: [...reminders] }
}

/** The series an event belongs to: an instance names it, the recurring event itself is it. */
function seriesOf(ev: GoogleEventEntry): { readonly seriesId?: string } {
  if (ev.recurringEventId !== undefined) return { seriesId: ev.recurringEventId }
  return ev.recurrence !== undefined && ev.recurrence.length > 0 ? { seriesId: ev.id } : {}
}

/**
 * The extras a plain copy into another calendar would lose, from what this event REALLY has:
 * guests other than the calendar's own entry, attachments, a video link. Popup reminders are not
 * a loss: they travel with the event (planning#1452). E-mail reminders are, a copy has none.
 */
export function googleEventCarries(ev: GoogleEventEntry): readonly CalendarMoveLoss[] {
  const out: CalendarMoveLoss[] = []
  if ((ev.attendees ?? []).some((a) => a.self !== true)) out.push('guests')
  if (ev.reminders?.useDefault === false && completeOverrides(ev).some((o) => o.method !== POPUP)) {
    out.push('reminders')
  }
  if ((ev.attachments ?? []).length > 0) out.push('attachments')
  if (ev.conferenceData !== undefined || ev.hangoutLink !== undefined) out.push('video-link')
  if (ev.visibility === 'private' || ev.visibility === 'confidential') out.push('private')
  if (ev.transparency === 'transparent') out.push('free')
  if (ev.colorId !== undefined) out.push('colour')
  return out
}

const GoogleErrorBodySchema = z.object({
  error: z.object({ errors: z.array(z.object({ reason: z.string().optional() })).optional() }),
})

/** The first Google error reason of an error body; undefined when the body is not Google's JSON. */
function errorReasonOf(text: string): string | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return undefined
  }
  const parsed = GoogleErrorBodySchema.safeParse(raw)
  return parsed.success ? parsed.data.error.errors?.[0]?.reason : undefined
}

export function createGoogleCalendarApi(
  getAccessToken: () => Promise<string>,
  http: { fetch: typeof fetch } = { fetch },
): GoogleCalendarApi {
  async function authed(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await getAccessToken()
    const res = await http.fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
    })
    if (!res.ok) {
      const text = await res.text()
      throw new GoogleApiError(
        res.status,
        `Google Calendar API ${res.status}: ${text.slice(0, 400)}`,
        errorReasonOf(text),
      )
    }
    return res
  }

  async function authedGet(url: string): Promise<unknown> {
    return (await authed(url)).json()
  }

  const eventsUrl = (calendarId: string): string =>
    `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`

  return {
    listCalendars: async () => {
      const raw = await authedGet(`${GOOGLE_CALENDAR_API}/users/me/calendarList?maxResults=250`)
      return parseItems(raw, GoogleCalendarListEntrySchema)
    },
    listEvents: async ({ calendarId, timeMin, timeMax }) => {
      const u = new URL(`${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`)
      u.searchParams.set('singleEvents', 'true')
      u.searchParams.set('orderBy', 'startTime')
      u.searchParams.set('timeMin', timeMin)
      u.searchParams.set('timeMax', timeMax)
      u.searchParams.set('maxResults', '2500')
      return parseItems(await authedGet(u.toString()), GoogleEventEntrySchema)
    },
    insertEvent: async ({ calendarId, body }) =>
      GoogleEventEntrySchema.parse(
        await (
          await authed(eventsUrl(calendarId), { method: 'POST', body: JSON.stringify(body) })
        ).json(),
      ),
    patchEvent: async ({ calendarId, eventId, body }) =>
      GoogleEventEntrySchema.parse(
        await (
          await authed(`${eventsUrl(calendarId)}/${encodeURIComponent(eventId)}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        ).json(),
      ),
    deleteEvent: async ({ calendarId, eventId }) => {
      await authed(`${eventsUrl(calendarId)}/${encodeURIComponent(eventId)}`, { method: 'DELETE' })
    },
    getEvent: async ({ calendarId, eventId }) =>
      GoogleEventEntrySchema.parse(
        await authedGet(`${eventsUrl(calendarId)}/${encodeURIComponent(eventId)}`),
      ),
    moveEvent: async ({ calendarId, eventId, destinationCalendarId }) => {
      const u = new URL(`${eventsUrl(calendarId)}/${encodeURIComponent(eventId)}/move`)
      u.searchParams.set('destination', destinationCalendarId)
      // Moving changes the organizer: tell nobody, the person moved it for themselves.
      u.searchParams.set('sendUpdates', 'none')
      return GoogleEventEntrySchema.parse(
        await (await authed(u.toString(), { method: 'POST' })).json(),
      )
    },
  }
}

/** The write ops a calendar declares, and why when it declares none. */
function writesOf(
  canWriteEvents: boolean,
  accessRole: string | undefined,
): Pick<CalendarInfo, 'writes' | 'writesBlocked'> {
  if (!WRITE_ROLES.has(accessRole ?? '')) {
    return { writes: [], writesBlocked: { reason: 'source-read-only' } }
  }
  if (!canWriteEvents) {
    return {
      writes: [],
      writesBlocked: {
        reason: 'reconnect-required',
        detail: `connected without calendar edits: ${RECONNECT_HINT}`,
      },
    }
  }
  return { writes: [...ALL_WRITES] }
}

export function createGoogleCalendarSource(
  deps: GoogleCalendarSourceDeps,
): ICalendarSourceProvider {
  const zone = (): string => deps.timeZone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone

  /** The connected, selected account that owns a stamped calendar, or the typed refusal. */
  function owner(
    stamped: string,
  ):
    | { readonly account: GoogleCalendarAccountView; readonly googleCalendarId: string }
    | Extract<CalendarWriteResult, { ok: false }> {
    const parsed = parseStampedCalendarId(stamped)
    const account =
      parsed === null ? undefined : deps.accounts().find((a) => a.brokerId === parsed.brokerId)
    if (parsed === null || account === undefined || !account.connected) {
      return { ok: false, reason: 'not-found', detail: `no connected account for '${stamped}'` }
    }
    if (!deps.selectedCalendarIds(parsed.brokerId).has(stamped)) {
      return { ok: false, reason: 'not-found', detail: `calendar '${stamped}' is not imported` }
    }
    if (!account.canWriteEvents) {
      return {
        ok: false,
        reason: 'read-only',
        detail: `this Google account was connected without calendar edits: ${RECONNECT_HINT}`,
      }
    }
    return { account, googleCalendarId: parsed.googleCalendarId }
  }

  /**
   * Google's DEFINITE answers of a plain write as a typed refusal: 401 / 403 `read-only` (the grant
   * or the role does not allow it, with the sign-in hint), 400 `invalid`, 404 / 410 `not-found`,
   * any other 4xx `source-failed`. A 408 (a timeout), a 5xx or a transport failure is NOT
   * definite: it returns null and the caller lets it propagate.
   */
  function writeRefusal(err: unknown): Extract<CalendarWriteResult, { ok: false }> | null {
    if (!(err instanceof GoogleApiError) || err.status === 408) return null
    if (err.status === 404 || err.status === 410) {
      return { ok: false, reason: 'not-found', detail: err.message }
    }
    if (err.status === 401 || err.status === 403) {
      return { ok: false, reason: 'read-only', detail: `${err.message}. ${RECONNECT_HINT}` }
    }
    if (err.status === 400) return { ok: false, reason: 'invalid', detail: err.message }
    if (err.status >= 400 && err.status < 500) {
      return { ok: false, reason: 'source-failed', detail: err.message }
    }
    return null
  }

  /**
   * The same for a MOVE, which also tells a 403 of a non-organizer apart: by the Google reason
   * `forbiddenForNonOrganizer`, the message text only when the body gave no reason.
   */
  function typedRefusal(
    err: unknown,
  ): { readonly reason: CalendarSourceMoveRefusalReason; readonly detail: string } | null {
    if (
      err instanceof GoogleApiError &&
      err.status === 403 &&
      (err.reason === undefined
        ? /organizer/i.test(err.message)
        : err.reason === 'forbiddenForNonOrganizer')
    ) {
      return { reason: 'not-organizer', detail: err.message }
    }
    const plain = writeRefusal(err)
    return plain === null ? null : { reason: plain.reason, detail: plain.detail ?? '' }
  }

  /**
   * Run one Calendar API write. Google's definite refusals answer typed ({@link typedRefusal});
   * any other failure propagates.
   */
  async function write(
    calendarId: string,
    call: (o: {
      readonly api: GoogleCalendarApi
      readonly googleCalendarId: string
      readonly stamped: string
    }) => Promise<CalendarWriteResult>,
  ): Promise<CalendarWriteResult> {
    const found = owner(calendarId)
    if ('ok' in found) return found
    try {
      return await call({
        api: found.account.api,
        googleCalendarId: found.googleCalendarId,
        stamped: calendarId,
      })
    } catch (err) {
      const refusal = writeRefusal(err)
      if (refusal !== null) return refusal
      throw err
    }
  }

  const answer = (stamped: string, entry: GoogleEventEntry): CalendarWriteResult => {
    const event = mapGoogleEvent(stamped, entry)
    return event === null ? { ok: true } : { ok: true, event }
  }

  /**
   * The events of the requested calendars, and every requested calendar that was NOT read
   * completely: its account needs a sign-in, Google did not answer for it, or it is not a calendar
   * this source knows right now. An unread calendar's missing events are "unknown", not "none".
   */
  async function readEvents(
    input: CalendarListEventsInput,
  ): Promise<CalendarListEventsCheckedResult> {
    const timeMin = new Date(input.startMs).toISOString()
    const timeMax = new Date(input.endMs).toISOString()
    const byBroker = new Map(deps.accounts().map((a) => [a.brokerId, a]))
    const requestIds =
      input.calendarIds !== undefined && input.calendarIds.length > 0
        ? input.calendarIds
        : [
            ...new Set(
              deps
                .accounts()
                .flatMap((account) =>
                  [...deps.selectedCalendarIds(account.brokerId).keys()].filter(
                    (stamped) => parseStampedCalendarId(stamped)?.brokerId === account.brokerId,
                  ),
                ),
            ),
          ]

    const events: CalendarEvent[] = []
    const unread: CalendarUnread[] = []
    for (const stamped of requestIds) {
      const parsed = parseStampedCalendarId(stamped)
      const account = parsed === null ? undefined : byBroker.get(parsed.brokerId)
      if (
        parsed === null ||
        account === undefined ||
        !deps.selectedCalendarIds(parsed.brokerId).has(stamped)
      ) {
        unread.push({ calendarId: stamped, reason: 'unreachable' })
        continue
      }
      if (!account.connected) {
        unread.push({ calendarId: stamped, reason: 'sign-in-required' })
        continue
      }
      try {
        const listed = await account.api.listEvents({
          calendarId: parsed.googleCalendarId,
          timeMin,
          timeMax,
        })
        for (const ev of listed) {
          const mapped = mapGoogleEvent(stamped, ev)
          if (mapped) events.push(mapped)
        }
      } catch (err) {
        deps.logger.warn('google calendar listEvents failed', {
          meta: {
            brokerId: parsed.brokerId,
            calendarId: parsed.googleCalendarId,
            error: err instanceof Error ? err.message : String(err),
          },
        })
        // A failed token refresh marks the account as needing a sign-in: read it again.
        const stillConnected =
          deps.accounts().find((a) => a.brokerId === parsed.brokerId)?.connected ?? false
        unread.push({
          calendarId: stamped,
          reason: stillConnected ? 'unreachable' : 'sign-in-required',
        })
      }
    }
    return { events, unread }
  }

  return {
    createEvent: (input: CalendarCreateEventInput) =>
      write(input.calendarId, async ({ api, googleCalendarId, stamped }) =>
        answer(
          stamped,
          await api.insertEvent({
            calendarId: googleCalendarId,
            body: {
              ...googleEventBody(input.event, zone()),
              ...(input.event.reminders !== undefined
                ? { reminders: googleRemindersBody(input.event.reminders, null) }
                : {}),
            },
          }),
        ),
      ),
    updateEvent: (input: CalendarUpdateEventInput) =>
      write(input.calendarId, async ({ api, googleCalendarId, stamped }) => {
        const asked = input.event.reminders
        // `null` = back to the calendar's default; a list = these popups, the rest kept. The
        // event is read first so its e-mail reminders survive the write.
        const reminders: GoogleEventReminders | undefined =
          asked === undefined
            ? undefined
            : asked === null
              ? { useDefault: true }
              : googleRemindersBody(
                  asked,
                  await api.getEvent({ calendarId: googleCalendarId, eventId: input.eventId }),
                )
        return answer(
          stamped,
          await api.patchEvent({
            calendarId: googleCalendarId,
            eventId: input.eventId,
            body: {
              ...googleEventBody(input.event, zone()),
              ...(reminders !== undefined ? { reminders } : {}),
            },
          }),
        )
      }),
    deleteEvent: (input: CalendarDeleteEventInput) =>
      write(input.calendarId, async ({ api, googleCalendarId }) => {
        await api.deleteEvent({ calendarId: googleCalendarId, eventId: input.eventId })
        return { ok: true }
      }),
    getEvent: async (input: CalendarGetEventInput): Promise<CalendarGetEventResult> => {
      const found = owner(input.calendarId)
      if ('ok' in found) return found
      try {
        const entry = await found.account.api.getEvent({
          calendarId: found.googleCalendarId,
          eventId: input.eventId,
        })
        // Only a regular event is moved or copied: the others (birthday, focus time, out of
        // office, working location, from Gmail) lose what makes them what they are in a copy and
        // the API moves none of them.
        if (entry.eventType !== undefined && entry.eventType !== 'default') {
          return {
            ok: false,
            reason: 'invalid',
            detail: `a '${entry.eventType}' event cannot be moved to another calendar`,
          }
        }
        const event = mapGoogleEvent(input.calendarId, entry)
        if (event === null) {
          return { ok: false, reason: 'invalid', detail: 'the event has no readable times' }
        }
        return { ok: true, event, carries: [...googleEventCarries(entry)] }
      } catch (err) {
        const refusal = writeRefusal(err)
        if (refusal !== null && !refusal.ok) {
          return { ok: false, reason: refusal.reason, detail: refusal.detail }
        }
        throw err
      }
    },
    moveEvent: async (input: CalendarSourceMoveInput): Promise<CalendarSourceMoveResult> => {
      const found = owner(input.calendarId)
      if ('ok' in found) return found
      const target = parseStampedCalendarId(input.targetCalendarId)
      if (
        target === null ||
        target.brokerId !== parseStampedCalendarId(input.calendarId)?.brokerId
      ) {
        return {
          ok: false,
          reason: 'unsupported',
          detail: 'the two calendars belong to different Google accounts',
        }
      }
      if (!deps.selectedCalendarIds(target.brokerId).has(input.targetCalendarId)) {
        return { ok: false, reason: 'unsupported', detail: 'the target calendar is not imported' }
      }
      // Both calendars must accept the change: nothing is sent when a role forbids it.
      let roles: ReadonlyMap<string, string | undefined>
      try {
        const listed = await found.account.api.listCalendars()
        roles = new Map(listed.map((c) => [c.id, c.accessRole]))
      } catch (err) {
        return {
          ok: false,
          reason: 'source-failed',
          detail: `the calendars could not be checked: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
      for (const id of [found.googleCalendarId, target.googleCalendarId]) {
        if (!WRITE_ROLES.has(roles.get(id) ?? '')) {
          return { ok: false, reason: 'unsupported', detail: 'a calendar of the move is read-only' }
        }
      }
      try {
        const entry = await found.account.api.moveEvent({
          calendarId: found.googleCalendarId,
          eventId: input.eventId,
          destinationCalendarId: target.googleCalendarId,
        })
        const event = mapGoogleEvent(input.targetCalendarId, entry)
        return event === null ? { ok: true } : { ok: true, event }
      } catch (err) {
        const refusal = typedRefusal(err)
        if (refusal !== null) return { ok: false, ...refusal }
        throw err
      }
    },
    listCalendars: async (): Promise<readonly CalendarInfo[]> => {
      const out: CalendarInfo[] = []
      const safeName = (known: string | undefined): string =>
        known !== undefined && known.trim() !== '' && !looksLikeAddress(known)
          ? known
          : NEUTRAL_CALENDAR_NAME
      const blockedRows = (
        account: GoogleCalendarAccountView,
        selected: ReadonlyMap<string, string>,
        reason: 'sign-in-required' | 'unreachable',
      ): readonly CalendarInfo[] => {
        const names = deps.knownCalendarNames?.(account.brokerId) ?? new Map<string, string>()
        return [...selected].map(([stamped, instanceId]) => ({
          id: stamped,
          instanceId,
          // The last name Google gave, else the record's own name; an address is never shown.
          name: safeName(names.get(stamped)),
          source: 'addon' as const,
          enabled: true,
          writes: [],
          ...(reason === 'sign-in-required'
            ? { writesBlocked: { reason: 'reconnect-required' as const } }
            : {}),
          readBlocked: {
            reason,
            detail: reason === 'sign-in-required' ? SIGN_IN_REQUIRED_DETAIL : UNREACHABLE_DETAIL,
          },
        }))
      }
      for (const account of deps.accounts()) {
        const selected = deps.selectedCalendarIds(account.brokerId)
        if (selected.size === 0) continue
        if (!account.connected) {
          out.push(...blockedRows(account, selected, 'sign-in-required'))
          continue
        }
        try {
          const list = await account.api.listCalendars()
          for (const c of list) {
            const stamped = stampCalendarId(account.brokerId, c.id)
            const instanceId = selected.get(stamped)
            if (instanceId === undefined) continue
            out.push({
              id: stamped,
              instanceId,
              name: c.summary,
              source: 'addon',
              enabled: true,
              // An event's popup reminders are read from and written to Google.
              storesReminders: true,
              // Writes only where the account's grant allows them AND the calendar's role does.
              ...writesOf(account.canWriteEvents, c.accessRole),
            })
            const alreadyKnown =
              deps.knownCalendarNames?.(account.brokerId).get(stamped) === c.summary
            if (alreadyKnown || looksLikeAddress(c.summary)) continue
            try {
              await deps.rememberCalendarName?.(instanceId, c.summary)
            } catch (err) {
              deps.logger.warn('google calendar name not remembered', {
                meta: {
                  brokerId: account.brokerId,
                  instanceId,
                  error: err instanceof Error ? err.message : String(err),
                },
              })
            }
          }
          // A selected calendar the answering account no longer lists was deleted from the
          // account: it is NOT unreachable, and stays omitted (the operator removes its record).
        } catch (err) {
          deps.logger.warn('google calendar listCalendars failed', {
            meta: {
              brokerId: account.brokerId,
              error: err instanceof Error ? err.message : String(err),
            },
          })
          // A failed token refresh marks the account as needing a sign-in: read it again.
          const stillConnected =
            deps.accounts().find((a) => a.brokerId === account.brokerId)?.connected ?? false
          out.push(
            ...blockedRows(account, selected, stillConnected ? 'unreachable' : 'sign-in-required'),
          )
        }
      }
      return out
    },
    listEvents: async (input: CalendarListEventsInput): Promise<readonly CalendarEvent[]> =>
      (await readEvents(input)).events,
    listEventsChecked: (input: CalendarListEventsInput): Promise<CalendarListEventsCheckedResult> =>
      readEvents(input),
  }
}
