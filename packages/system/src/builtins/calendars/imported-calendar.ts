/**
 * Imported calendars: an operator imports a CSV / Excel table and it becomes a calendar like any
 * other. One `imported-calendar` entry per calendar (an `integration-instances` instance of the
 * function cap `calendar-source`), and one `imported-events` record per calendar holding its rows.
 * The rows REPLACE on every import; deleting the instance deletes its events.
 */
import {
  type CalendarEvent,
  type CalendarInfo,
  type CalendarListEventsInput,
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

export type ImportedEventsBody = {
  readonly instanceId: string
  readonly rows: readonly ImportedCalendarRow[]
}
const ImportedEventsBodySchema: z.ZodType<ImportedEventsBody> = z.object({
  instanceId: z.string().min(1),
  rows: z.array(ImportedCalendarRowSchema),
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
export function importedRowToEvent(
  instanceId: string,
  index: number,
  row: ImportedCalendarRow,
): CalendarEvent | null {
  const date = parseDate(row.date)
  if (date === null) return null
  const base = {
    id: `${instanceId}:${row.date}:${index}`,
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
  readonly rowsOf: (instanceId: string) => Promise<readonly ImportedCalendarRow[]>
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
        }),
      ),
    listEvents: async (input: CalendarListEventsInput): Promise<readonly CalendarEvent[]> => {
      const wanted = input.calendarIds !== undefined ? new Set(input.calendarIds) : null
      const out: CalendarEvent[] = []
      for (const calendar of await deps.listCalendars()) {
        if (wanted !== null && !wanted.has(calendar.id)) continue
        const rows = await deps.rowsOf(calendar.id)
        rows.forEach((row, index) => {
          const event = importedRowToEvent(calendar.id, index, row)
          if (event === null) return
          if (event.endMs <= input.startMs || event.startMs >= input.endMs) return
          out.push(event)
        })
      }
      return out
    },
  }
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

  async rowsOf(instanceId: string): Promise<readonly ImportedCalendarRow[]> {
    return (await this.events.get(instanceId))?.data.rows ?? []
  }

  /** Make the calendar hold exactly `rows`; a row that cannot become an event is rejected. */
  async replaceEvents(
    instanceId: string,
    rows: readonly ImportedCalendarRow[],
  ): Promise<ImportResult> {
    if ((await this.calendars.get(instanceId)) === null) {
      throw new Error(`imported calendar '${instanceId}' not found`)
    }
    const accepted: ImportedCalendarRow[] = []
    const reasons: string[] = []
    rows.forEach((row, index) => {
      const parsed = ImportedCalendarRowSchema.safeParse(row)
      if (parsed.success && parseDate(parsed.data.date) !== null) accepted.push(parsed.data)
      else {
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
    return { imported: accepted.length, rejected: rows.length - accepted.length }
  }

  source(): ICalendarSourceProvider {
    return createImportedCalendarSource({
      listCalendars: () => this.listEnabled(),
      rowsOf: (id) => this.rowsOf(id),
    })
  }
}
