/**
 * Every person's own calendar reminder rule (planning#1452): one row per user id, stamped with
 * its owner. A person with no row follows no calendar.
 *
 * A row that cannot be read is NEVER answered as "follows nothing": a read of one person throws,
 * and the read of everybody names the rows it could not read, so the reminder plan of that person
 * is left exactly as it is (a failed read changes nothing).
 */
import {
  defaultCalendarNotifications,
  type MyCalendarNotifications,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import {
  CalendarNotifyUserBodySchema,
  calendarsRecordKinds,
  type CalendarNotifyUserBody,
} from './record-kinds.js'

const PAGE = 200

export interface StoredCalendarRule {
  readonly userId: string
  readonly settings: MyCalendarNotifications
}

export interface StoredCalendarRules {
  readonly rules: readonly StoredCalendarRule[]
  /** The user ids whose row exists and could not be read as a rule. */
  readonly unreadable: readonly string[]
}

/** The stored row of a person is not a rule this code can read. */
export class CalendarRuleUnreadableError extends Error {
  constructor(readonly userId: string) {
    super('the stored calendar reminder rule cannot be read')
    this.name = 'CalendarRuleUnreadableError'
  }
}

function settingsOf(body: CalendarNotifyUserBody): MyCalendarNotifications {
  return {
    remindersEnabled: body.remindersEnabled,
    followed: body.followed,
    allDayTime: body.allDayTime,
    mute: body.mute,
    destinationIds: body.destinationIds,
  }
}

export class CalendarNotifyStore {
  constructor(private readonly kind: RecordKindHandle<CalendarNotifyUserBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): CalendarNotifyStore {
    return new CalendarNotifyStore(records.kind(calendarsRecordKinds['notify-user']))
  }

  /** The person's rule; the defaults when they never saved one. Throws when the row is unreadable. */
  async load(userId: string): Promise<MyCalendarNotifications> {
    const row = await this.kind.get(userId)
    if (row === null) return defaultCalendarNotifications()
    const parsed = CalendarNotifyUserBodySchema.safeParse(row.data)
    if (!parsed.success) throw new CalendarRuleUnreadableError(userId)
    return settingsOf(parsed.data)
  }

  async save(userId: string, settings: MyCalendarNotifications, nowMs: number): Promise<void> {
    const body = CalendarNotifyUserBodySchema.parse({
      ...settings,
      ownerUserId: userId,
      updatedAt: nowMs,
    })
    await this.kind.put({ id: userId, data: body })
  }

  /** Every saved rule. A failed read throws; a row that is not a rule is named, never dropped. */
  async listAll(): Promise<StoredCalendarRules> {
    const rules: StoredCalendarRule[] = []
    const unreadable: string[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        order: 'id',
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) {
        const parsed = CalendarNotifyUserBodySchema.safeParse(row.data)
        if (parsed.success) rules.push({ userId: row.id, settings: settingsOf(parsed.data) })
        else unreadable.push(row.id)
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return { rules, unreadable }
  }
}
