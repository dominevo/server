/** The stored reminder plan (planning#1452): one row per reminder, its id the occurrence key. */
import type { RecordKindHandle, RecordsAccess } from '@dominevo/types'
import {
  CalendarReminderLedgerBodySchema,
  calendarsRecordKinds,
  type CalendarReminderLedgerBody,
} from './record-kinds.js'

const PAGE = 200

export interface LedgerRow {
  readonly key: string
  readonly body: CalendarReminderLedgerBody
}

export class CalendarReminderLedger {
  constructor(private readonly kind: RecordKindHandle<CalendarReminderLedgerBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): CalendarReminderLedger {
    return new CalendarReminderLedger(records.kind(calendarsRecordKinds['reminder-ledger']))
  }

  async put(key: string, body: CalendarReminderLedgerBody): Promise<void> {
    const data = CalendarReminderLedgerBodySchema.parse(body)
    await this.kind.put({ id: key, at: data.dueMs, data })
  }

  /** One row by its key, whenever it was due. `null`: no such row, or one that is not a reminder. */
  async get(key: string): Promise<CalendarReminderLedgerBody | null> {
    const row = await this.kind.get(key)
    if (row === null) return null
    const parsed = CalendarReminderLedgerBodySchema.safeParse(row.data)
    return parsed.success ? parsed.data : null
  }

  /** Every row due at or after `sinceMs`, whatever its state. A failed read throws. */
  async dueSince(sinceMs: number): Promise<readonly LedgerRow[]> {
    return this.pages((cursor) =>
      this.kind.query({
        atFrom: sinceMs,
        order: 'at',
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      }),
    )
  }

  /** The rows still waiting to be raised that are due at or before `untilMs`. */
  async plannedDueBy(untilMs: number): Promise<readonly LedgerRow[]> {
    return this.pages((cursor) =>
      this.kind.query({
        where: { state: 'planned', dueMs: { lte: untilMs } },
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      }),
    )
  }

  private async pages(
    read: (
      cursor: string | undefined,
    ) => ReturnType<RecordKindHandle<CalendarReminderLedgerBody>['query']>,
  ): Promise<readonly LedgerRow[]> {
    const out: LedgerRow[] = []
    let cursor: string | undefined
    do {
      const page = await read(cursor)
      for (const row of page.records) {
        const parsed = CalendarReminderLedgerBodySchema.safeParse(row.data)
        // A row that is not a reminder cannot be raised or cancelled; it expires with its ttl.
        if (parsed.success) out.push({ key: row.id, body: parsed.data })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }
}
