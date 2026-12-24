/**
 * Imported calendars: an operator imports a CSV / Excel table and it becomes a calendar like any
 * other. One `imported-calendar` entry per calendar (an `integration-instances` instance of the
 * function cap `calendar-source`), and one `imported-events` record per calendar holding its rows.
 * The rows REPLACE on every import; deleting the instance deletes its events.
 */
import {
  type CalendarCreateEventInput,
  type CalendarDeleteEventInput,
  type CalendarEvent,
  type CalendarEventDraft,
  type CalendarGetEventInput,
  type CalendarGetEventResult,
  type CalendarInfo,
  type CalendarListEventsCheckedResult,
  type CalendarListEventsInput,
  type CalendarUnread,
  type CalendarUpdateEventInput,
  type CalendarWriteResult,
  type DefinedRecordKind,
  defineEntryKind,
  defineRecordKinds,
  entryBody,
  type ICalendarSourceProvider,
  type ImportedCalendarRow,
  ImportedCalendarRowSchema,
  type InstanceChange,
  isInstanceOn,
  RECORD_MAX_DATA_BYTES,
  RecordIntegrationInstances,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { z } from 'zod'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const LIST_MAX = 1000

export const IMPORTED_CALENDAR_KIND = 'imported-calendar'

/** Checked against the schema by its annotation: a drifted field fails the typecheck. */
export type ImportedCalendarBody = {
  readonly name: string
  readonly enabled?: boolean | undefined
}
const ImportedCalendarBodySchema: z.ZodType<ImportedCalendarBody> = entryBody({})

export type ImportedCalendarEntryKind = DefinedRecordKind<z.ZodType<ImportedCalendarBody>>

export const importedCalendarEntryKind: ImportedCalendarEntryKind = defineEntryKind(
  IMPORTED_CALENDAR_KIND,
  {
    title: 'Imported calendars',
    schema: ImportedCalendarBodySchema,
    writeTrigger: 'an operator adds an imported calendar',
  },
)

/**
 * A stored row. `uid` names the event for ever: it is minted when the row is imported or created
 * (`replaceEvents`, `createEvent`), and a row stored before the field existed gets one the first
 * time the calendar is loaded (`rowsOf`), so an event id never changes on a later edit. The
 * stored shape keeps `uid` optional only to read those older rows; {@link MintedCalendarRow} is
 * what the rest of the code sees.
 */
export type StoredCalendarRow = ImportedCalendarRow & { readonly uid?: string | undefined }
export type MintedCalendarRow = ImportedCalendarRow & { readonly uid: string }
const StoredCalendarRowSchema: z.ZodType<StoredCalendarRow> = ImportedCalendarRowSchema.extend({
  uid: z.string().min(1).optional(),
})

export type ImportedEventsBody = {
  readonly instanceId: string
  readonly rows: readonly StoredCalendarRow[]
}
const ImportedEventsBodySchema: z.ZodType<ImportedEventsBody> = z.object({
  instanceId: z.string().min(1),
  rows: z.array(StoredCalendarRowSchema),
})

const _importedEventsKinds = defineRecordKinds({
  'imported-events': {
    schema: ImportedEventsBodySchema,
    class: 'config',
    writeTrigger: '`importCalendarEvents` replaces the rows of one imported calendar',
    device: 'none',
    at: 'none',
    maxDataBytes: RECORD_MAX_DATA_BYTES,
    indexes: [{ name: 'instance', fields: ['instanceId'] }],
    retention: {
      none: 'the events of an imported calendar go only with the calendar or a re-import',
    },
  },
})

export type ImportedEventsKind = DefinedRecordKind<z.ZodType<ImportedEventsBody>>

export const importedEventsKind: ImportedEventsKind = _importedEventsKinds['imported-events']

/** Every kind the imported calendars own, for `records.declare`. */
export const importedCalendarRecordKinds: {
  readonly 'imported-calendar': ImportedCalendarEntryKind
  readonly 'imported-events': ImportedEventsKind
} = {
  'imported-calendar': importedCalendarEntryKind,
  'imported-events': importedEventsKind,
}

function parseDate(date: string): { y: number; m: number; d: number } | null {
  const [y, m, d] = date.split('-').map(Number)
  if (y === undefined || m === undefined || d === undefined) return null
  const probe = new Date(Date.UTC(y, m - 1, d))
  const real =
    probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d
  return real ? { y, m, d } : null
}

function clock(time: string): { h: number; min: number } {
  const [h, min] = time.split(':').map(Number)
  return { h: h ?? 0, min: min ?? 0 }
}

/**
 * One row as a calendar event. No time: all-day, UTC midnight of the date to +24 h (the contract
 * of `calendar-source`). Timed: read in the hub's local timezone; the end is `endTime`, or one
 * hour after the start when there is none or it does not come after the start. Null when the date
 * does not exist (2026-02-31).
 */
export function importedEventId(instanceId: string, row: MintedCalendarRow): string {
  return `${instanceId}:${row.uid}`
}

export function importedRowToEvent(
  instanceId: string,
  row: MintedCalendarRow,
): CalendarEvent | null {
  const date = parseDate(row.date)
  if (date === null) return null
  const base = {
    id: importedEventId(instanceId, row),
    calendarId: instanceId,
    title: row.title,
    ...(row.description !== undefined ? { description: row.description } : {}),
    ...(row.location !== undefined ? { location: row.location } : {}),
  }
  if (row.time === undefined) {
    const startMs = Date.UTC(date.y, date.m - 1, date.d)
    return { ...base, startMs, endMs: startMs + DAY_MS, allDay: true }
  }
  const start = clock(row.time)
  const startMs = new Date(date.y, date.m - 1, date.d, start.h, start.min).getTime()
  let endMs = startMs + HOUR_MS
  if (row.endTime !== undefined) {
    const end = clock(row.endTime)
    const candidate = new Date(date.y, date.m - 1, date.d, end.h, end.min).getTime()
    if (candidate > startMs) endMs = candidate
  }
  return { ...base, startMs, endMs }
}

export interface ImportedCalendarListing {
  readonly id: string
  readonly name: string
}

export interface ImportedCalendarSourceDeps {
  /** The ENABLED imported calendars. */
  readonly listCalendars: () => Promise<readonly ImportedCalendarListing[]>
  readonly rowsOf: (instanceId: string) => Promise<readonly MintedCalendarRow[]>
}

/** The `calendar-source` provider of the imported calendars. */
export function createImportedCalendarSource(
  deps: ImportedCalendarSourceDeps,
): ICalendarSourceProvider {
  return {
    listCalendars: async (): Promise<readonly CalendarInfo[]> =>
      (await deps.listCalendars()).map(
        (c): CalendarInfo => ({
          id: c.id,
          instanceId: c.id,
          name: c.name,
          source: 'imported',
          enabled: true,
          writes: ['create', 'update', 'delete'],
        }),
      ),
    listEvents: async (input: CalendarListEventsInput): Promise<readonly CalendarEvent[]> => {
      const wanted = input.calendarIds !== undefined ? new Set(input.calendarIds) : null
      const out: CalendarEvent[] = []
      for (const calendar of await deps.listCalendars()) {
        if (wanted !== null && !wanted.has(calendar.id)) continue
        const rows = await deps.rowsOf(calendar.id)
        rows.forEach((row) => {
          const event = importedRowToEvent(calendar.id, row)
          if (event === null) return
          if (event.endMs <= input.startMs || event.startMs >= input.endMs) return
          out.push(event)
        })
      }
      return out
    },
    listEventsChecked: async (
      input: CalendarListEventsInput,
    ): Promise<CalendarListEventsCheckedResult> => {
      const wanted = input.calendarIds !== undefined ? new Set(input.calendarIds) : null
      const events: CalendarEvent[] = []
      const unread: CalendarUnread[] = []
      const read = new Set<string>()
      for (const calendar of await deps.listCalendars()) {
        if (wanted !== null && !wanted.has(calendar.id)) continue
        try {
          const rows = await deps.rowsOf(calendar.id)
          rows.forEach((row) => {
            const event = importedRowToEvent(calendar.id, row)
            if (event === null) return
            if (event.endMs <= input.startMs || event.startMs >= input.endMs) return
            events.push(event)
          })
          read.add(calendar.id)
        } catch {
          // The rows of this calendar could not be read: it is named, never reported as empty.
          unread.push({ calendarId: calendar.id, reason: 'unreachable' })
        }
      }
      for (const id of wanted ?? []) {
        if (!read.has(id) && !unread.some((u) => u.calendarId === id)) {
          unread.push({ calendarId: id, reason: 'unreachable' })
        }
      }
      return { events, unread }
    },
  }
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** The fields of a draft a stored row is built from (a create and an update share them). */
export type ImportedRowFields = Pick<
  CalendarEventDraft,
  'title' | 'startMs' | 'endMs' | 'allDay' | 'description' | 'location'
>

/**
 * The stored row an event draft becomes, or the reason it cannot be one. A row holds one date and
 * an optional `HH:MM` pair (hub local time), so an all-day event must be exactly one UTC date and a
 * timed event must start and end on the same local day.
 */
export function draftToImportedRow(
  draft: ImportedRowFields,
): { readonly row: ImportedCalendarRow } | { readonly invalid: string } {
  const base = {
    title: draft.title,
    ...(draft.description !== undefined && draft.description !== ''
      ? { description: draft.description }
      : {}),
    ...(draft.location !== undefined && draft.location !== '' ? { location: draft.location } : {}),
  }
  let row: ImportedCalendarRow
  if (draft.allDay === true) {
    const d = new Date(draft.startMs)
    const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    if (draft.startMs !== midnight || draft.endMs !== midnight + DAY_MS) {
      return { invalid: 'an imported all-day event is exactly one date' }
    }
    row = {
      ...base,
      date: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
    }
  } else {
    const start = new Date(draft.startMs)
    const end = new Date(draft.endMs)
    const sameDay =
      start.getFullYear() === end.getFullYear() &&
      start.getMonth() === end.getMonth() &&
      start.getDate() === end.getDate()
    if (!sameDay) return { invalid: 'an imported timed event must end the day it starts' }
    const hhmm = (d: Date): string => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    row = {
      ...base,
      date: `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`,
      time: hhmm(start),
      endTime: hhmm(end),
    }
  }
  const parsed = ImportedCalendarRowSchema.safeParse(row)
  return parsed.success
    ? { row: parsed.data }
    : { invalid: parsed.error.issues[0]?.message ?? 'invalid' }
}

function slugOf(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return slug === '' ? 'calendar' : slug
}

export interface ImportResult {
  readonly imported: number
  readonly rejected: number
}

/** The slice of the addon logger the import writes to. */
export interface ImportedCalendarsLogger {
  info(message: string, extra?: { readonly meta?: Record<string, unknown> }): void
}

const REJECT_REASONS_LOGGED = 5

interface RowsChange {
  readonly rows: readonly MintedCalendarRow[]
  /** The row an answer reads the event from; null for a delete. */
  readonly index: number | null
}

function withUid(row: StoredCalendarRow): MintedCalendarRow {
  return { ...row, uid: row.uid ?? crypto.randomUUID() }
}

function notFound(eventId: string): CalendarWriteResult {
  return { ok: false, reason: 'not-found', detail: `no event '${eventId}'` }
}

function eventResult(
  instanceId: string,
  rows: readonly MintedCalendarRow[],
  index: number,
): CalendarWriteResult {
  const row = rows[index]
  const event = row === undefined ? null : importedRowToEvent(instanceId, row)
  return event === null ? { ok: true } : { ok: true, event }
}

export class ImportedCalendars {
  private readonly calendars: RecordKindHandle<ImportedCalendarBody>
  private readonly events: RecordKindHandle<ImportedEventsBody>
  readonly instances: RecordIntegrationInstances<ImportedCalendarBody>

  constructor(
    records: Pick<RecordsAccess, 'kind' | 'owner'>,
    private readonly logger?: ImportedCalendarsLogger,
  ) {
    this.calendars = records.kind(importedCalendarEntryKind)
    this.events = records.kind(importedEventsKind)
    this.instances = new RecordIntegrationInstances<ImportedCalendarBody>(
      records,
      importedCalendarEntryKind,
      {
        description: {
          role: 'services',
          instanceMode: 'multiple',
          kind: IMPORTED_CALENDAR_KIND,
          canTest: false,
          kinds: [
            {
              id: IMPORTED_CALENDAR_KIND,
              label: 'Imported calendar (CSV / Excel)',
              functionCap: 'calendar-source',
              role: 'services',
            },
          ],
        },
        formSchema: () => ({ sections: [] }),
        initialBody: (name): ImportedCalendarBody => ({ name }),
        mintId: ({ name }) => `imported-${slugOf(name)}-${crypto.randomUUID().slice(0, 6)}`,
        configured: () => true,
        onChanged: (id, change) => this.onChanged(id, change),
      },
    )
  }

  /** Deleting the calendar deletes its events. */
  private async onChanged(id: string, change: InstanceChange): Promise<void> {
    if (change === 'deleted') await this.events.delete(id)
  }

  /** The enabled calendars. */
  async listEnabled(): Promise<readonly ImportedCalendarListing[]> {
    const page = await this.calendars.query({ limit: LIST_MAX })
    return page.records
      .filter((record) => isInstanceOn(record.id))
      .map((record) => ({ id: record.id, name: record.data.name }))
  }

  /**
   * The rows of a calendar, each with its `uid`. A row stored before the field existed is given one
   * here, once, and the calendar is written back, so the id a listing shows never changes. Runs in
   * the write queue: a load never races an edit.
   */
  rowsOf(instanceId: string): Promise<readonly MintedCalendarRow[]> {
    return this.serialized(() => this.loadMinted(instanceId))
  }

  private async loadMinted(instanceId: string): Promise<readonly MintedCalendarRow[]> {
    const stored = (await this.events.get(instanceId))?.data.rows ?? []
    if (stored.every((row) => row.uid !== undefined)) return stored.map(withUid)
    const minted = stored.map(withUid)
    await this.events.put({ id: instanceId, data: { instanceId, rows: minted } })
    return minted
  }

  /** Make the calendar hold exactly `rows`; a row that cannot become an event is rejected. */
  async replaceEvents(
    instanceId: string,
    rows: readonly ImportedCalendarRow[],
  ): Promise<ImportResult> {
    if ((await this.calendars.get(instanceId)) === null) {
      throw new Error(`imported calendar '${instanceId}' not found`)
    }
    const accepted: MintedCalendarRow[] = []
    const reasons: string[] = []
    rows.forEach((row, index) => {
      const parsed = ImportedCalendarRowSchema.safeParse(row)
      if (parsed.success && parseDate(parsed.data.date) !== null) {
        accepted.push({ ...parsed.data, uid: crypto.randomUUID() })
      } else {
        const why = parsed.success ? 'the date does not exist' : parsed.error.issues[0]?.message
        reasons.push(`row ${index + 1} (${row.date}): ${why ?? 'invalid'}`)
      }
    })
    const data: ImportedEventsBody = { instanceId, rows: accepted }
    const bytes = Buffer.byteLength(JSON.stringify(data))
    if (bytes > RECORD_MAX_DATA_BYTES) {
      throw new Error(
        `This calendar is too large to import: ${Math.ceil(bytes / 1024)} KB of events, the limit is ${Math.floor(RECORD_MAX_DATA_BYTES / 1024)} KB. Split the file or shorten titles and notes.`,
      )
    }
    if (reasons.length > 0) {
      this.logger?.info('imported calendar rows rejected', {
        meta: {
          instanceId,
          rejected: reasons.length,
          firstReasons: reasons.slice(0, REJECT_REASONS_LOGGED),
        },
      })
    }
    await this.events.put({ id: instanceId, data })
    return {
      imported: accepted.length,
      rejected: rows.length - accepted.length,
    }
  }

  /** Writes read-modify-write one record; they run one at a time. */
  private writing: Promise<unknown> = Promise.resolve()

  private serialized<T>(job: () => Promise<T>): Promise<T> {
    const run = this.writing.then(job, job)
    this.writing = run.catch(() => undefined)
    return run
  }

  /** One edit of a calendar's rows, located by the id its listing carried. */
  private async writeRows(
    instanceId: string,
    change: (rows: readonly MintedCalendarRow[]) => CalendarWriteResult | RowsChange,
  ): Promise<CalendarWriteResult> {
    return this.serialized(async () => {
      if (!(await this.listEnabled()).some((c) => c.id === instanceId)) {
        return { ok: false, reason: 'not-found', detail: `no imported calendar '${instanceId}'` }
      }
      const next = change(await this.loadMinted(instanceId))
      if ('ok' in next) return next
      const data: ImportedEventsBody = { instanceId, rows: next.rows }
      if (Buffer.byteLength(JSON.stringify(data)) > RECORD_MAX_DATA_BYTES) {
        return { ok: false, reason: 'invalid', detail: 'this calendar is full' }
      }
      await this.events.put({ id: instanceId, data })
      return next.index === null ? { ok: true } : eventResult(instanceId, next.rows, next.index)
    })
  }

  private locate(instanceId: string, rows: readonly MintedCalendarRow[], eventId: string): number {
    return rows.findIndex((row) => importedEventId(instanceId, row) === eventId)
  }

  createEvent(input: CalendarCreateEventInput): Promise<CalendarWriteResult> {
    const built = draftToImportedRow(input.event)
    if ('invalid' in built) {
      return Promise.resolve({ ok: false, reason: 'invalid', detail: built.invalid })
    }
    return this.writeRows(input.calendarId, (rows) => {
      const next = [...rows, { ...built.row, uid: crypto.randomUUID() }]
      return { rows: next, index: next.length - 1 }
    })
  }

  updateEvent(input: CalendarUpdateEventInput): Promise<CalendarWriteResult> {
    const built = draftToImportedRow(input.event)
    if ('invalid' in built) {
      return Promise.resolve({ ok: false, reason: 'invalid', detail: built.invalid })
    }
    return this.writeRows(input.calendarId, (rows) => {
      const index = this.locate(input.calendarId, rows, input.eventId)
      const current = rows[index]
      if (current === undefined) return notFound(input.eventId)
      return {
        rows: rows.map((row, i) => (i === index ? { ...built.row, uid: current.uid } : row)),
        index,
      }
    })
  }

  deleteEvent(input: CalendarDeleteEventInput): Promise<CalendarWriteResult> {
    return this.writeRows(input.calendarId, (rows) => {
      const index = this.locate(input.calendarId, rows, input.eventId)
      if (index < 0) return notFound(input.eventId)
      return { rows: rows.filter((_, i) => i !== index), index: null }
    })
  }

  /** One event with the extras it carries: a table row holds none (planning#1501). */
  async getEvent(input: CalendarGetEventInput): Promise<CalendarGetEventResult> {
    if (!(await this.listEnabled()).some((c) => c.id === input.calendarId)) {
      return {
        ok: false,
        reason: 'not-found',
        detail: `no imported calendar '${input.calendarId}'`,
      }
    }
    const rows = await this.loadMinted(input.calendarId)
    const row = rows[this.locate(input.calendarId, rows, input.eventId)]
    const event = row === undefined ? null : importedRowToEvent(input.calendarId, row)
    return event === null
      ? { ok: false, reason: 'not-found', detail: `no event '${input.eventId}'` }
      : { ok: true, event, carries: [] }
  }

  source(): ICalendarSourceProvider {
    return {
      ...createImportedCalendarSource({
        listCalendars: () => this.listEnabled(),
        rowsOf: (id) => this.rowsOf(id),
      }),
      createEvent: (input) => this.createEvent(input),
      updateEvent: (input) => this.updateEvent(input),
      deleteEvent: (input) => this.deleteEvent(input),
      getEvent: (input) => this.getEvent(input),
    }
  }
}
