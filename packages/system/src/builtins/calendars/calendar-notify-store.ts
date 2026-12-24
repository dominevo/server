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
  /** When it was last changed, in epoch ms, always later than the time before; 0 = never saved. */
  readonly rev: number
}

/** `conflict`: the rule changed since `ifRev` and nothing was stored; `rule` is what is stored. */
export interface CalendarRuleChange {
  readonly status: 'saved' | 'conflict'
  readonly rule: StoredCalendarRule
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
  /** One change at a time: a change reads the row it writes over. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly kind: RecordKindHandle<CalendarNotifyUserBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): CalendarNotifyStore {
    return new CalendarNotifyStore(records.kind(calendarsRecordKinds['notify-user']))
  }

  /** The person's rule; the defaults when they never saved one. Throws when the row is unreadable. */
  async read(userId: string): Promise<StoredCalendarRule> {
    const row = await this.kind.get(userId)
    if (row === null) return { userId, settings: defaultCalendarNotifications(), rev: 0 }
    const parsed = CalendarNotifyUserBodySchema.safeParse(row.data)
    if (!parsed.success) throw new CalendarRuleUnreadableError(userId)
    return { userId, settings: settingsOf(parsed.data), rev: parsed.data.updatedAt }
  }

  async load(userId: string): Promise<MyCalendarNotifications> {
    return (await this.read(userId)).settings
  }

  async save(userId: string, settings: MyCalendarNotifications, nowMs: number): Promise<void> {
    await this.change(userId, undefined, () => settings, nowMs)
  }

  /** Changes a person's rule, only when it is still at `ifRev` if one is given. */
  change(
    userId: string,
    ifRev: number | undefined,
    next: (current: MyCalendarNotifications) => MyCalendarNotifications,
    nowMs: number,
  ): Promise<CalendarRuleChange> {
    return this.locked(async () => {
      const current = await this.read(userId)
      if (ifRev !== undefined && ifRev !== current.rev) return { status: 'conflict', rule: current }
      const body = CalendarNotifyUserBodySchema.parse({
        ...next(current.settings),
        ownerUserId: userId,
        updatedAt: Math.max(nowMs, current.rev + 1),
      })
      await this.kind.put({ id: userId, data: body })
      return {
        status: 'saved',
        rule: { userId, settings: settingsOf(body), rev: body.updatedAt },
      }
    })
  }

  /** Forgets a person's rule: they are back to one never saved. */
  remove(userId: string): Promise<void> {
    return this.locked(async () => {
      await this.kind.delete(userId)
    })
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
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
        if (parsed.success) {
          rules.push({
            userId: row.id,
            settings: settingsOf(parsed.data),
            rev: parsed.data.updatedAt,
          })
        } else unreadable.push(row.id)
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return { rules, unreadable }
  }
}
