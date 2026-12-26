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
  type RuleDelivery,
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
  /** Absent: the person never chose how it is delivered. */
  readonly delivery?: RuleDelivery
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

/** The settings, with any key a later version stored beside them. */
function settingsOf(body: CalendarNotifyUserBody): MyCalendarNotifications {
  const { ownerUserId: _owner, updatedAt: _rev, delivery: _delivery, ...settings } = body
  return settings
}

function ruleOf(userId: string, body: CalendarNotifyUserBody): StoredCalendarRule {
  return {
    userId,
    settings: settingsOf(body),
    rev: body.updatedAt,
    ...(body.delivery !== undefined ? { delivery: body.delivery } : {}),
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
    return ruleOf(userId, parsed.data)
  }

  async load(userId: string): Promise<MyCalendarNotifications> {
    return (await this.read(userId)).settings
  }

  async save(userId: string, settings: MyCalendarNotifications, nowMs: number): Promise<void> {
    await this.change(userId, undefined, () => settings, nowMs)
  }

  /**
   * Changes a person's rule, only when it is still at `ifRev` if one is given. Without `delivery`
   * the stored one stays.
   */
  change(
    userId: string,
    ifRev: number | undefined,
    next: (current: MyCalendarNotifications) => MyCalendarNotifications,
    nowMs: number,
    delivery?: RuleDelivery,
  ): Promise<CalendarRuleChange> {
    return this.locked(async () => {
      const current = await this.read(userId)
      if (ifRev !== undefined && ifRev !== current.rev) return { status: 'conflict', rule: current }
      const kept = delivery ?? current.delivery
      const body = CalendarNotifyUserBodySchema.parse({
        ...next(current.settings),
        ...(kept !== undefined ? { delivery: kept } : {}),
        ownerUserId: userId,
        updatedAt: Math.max(nowMs, current.rev + 1),
      })
      await this.kind.put({ id: userId, data: body })
      return { status: 'saved', rule: ruleOf(userId, body) }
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
          rules.push(ruleOf(row.id, parsed.data))
        } else unreadable.push(row.id)
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return { rules, unreadable }
  }
}
