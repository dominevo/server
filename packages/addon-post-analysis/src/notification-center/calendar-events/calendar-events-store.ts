/**
 * Durable calendar-events rule set.
 *
 * Records migration (phase 2, step 21): uses `RecordKindHandle<CalendarEventsRuleBody>`
 * over the `notification-center/calendar-events-rules` record kind instead of
 * the legacy `DurableLedger`. Owner stamp: `pipeline-analytics` (the hosting addon).
 *
 * In-memory mirror + write-through: a failed persist never leaves a phantom
 * in-RAM rule the next boot will not know.
 */

import type { IScopedLogger, RecordKindHandle, RecordsAccess } from '@dominevo/types'
import { ncRecordKinds, type CalendarEventsRuleBody } from '../record-kinds.js'
import {
  type NcCalendarEventsHandover,
  type NcCalendarEventsRule,
  NcCalendarEventsRuleSchema,
} from './calendar-events-rule.js'
import { staleIdsDropped, storedTags } from '../rule-tags.js'

/**
 * @durable class=config owner=pipeline-analytics
 *   write="the producer stamps a delivered window via markGenerated, or the hand-over to the calendars builtin moves on"
 *   retention="none — a row goes only when the operator deletes the rule."
 */
export const NC_CALENDAR_EVENTS_RULES_COLLECTION = 'notification-center:calendar-events-rules'

export interface NcCalendarEventsStoreRecordsDeps {
  readonly kind: RecordKindHandle<CalendarEventsRuleBody>
  readonly logger: IScopedLogger
  readonly now?: () => number
}

export type NcCalendarEventsStoreDeps = NcCalendarEventsStoreRecordsDeps

/** A change to a rule that is being handed over: it would be lost, or would stop the hand-over. */
export class CalendarEventsRuleMovingError extends Error {
  constructor(ruleId: string) {
    super(`this calendar digest is being moved to the calendars, try again in a minute: ${ruleId}`)
    this.name = 'CalendarEventsRuleMovingError'
  }
}

export class NcCalendarEventsStore {
  private readonly byId = new Map<string, NcCalendarEventsRule>()
  private readonly kind: RecordKindHandle<CalendarEventsRuleBody>
  private readonly logger: IScopedLogger
  private readonly now: () => number
  /** One read or write of the rows at a time: a reload must not bring back what a write replaced. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(deps: NcCalendarEventsStoreDeps) {
    this.logger = deps.logger
    this.now = deps.now ?? ((): number => Date.now())
    this.kind = deps.kind
  }

  static of(
    records: Pick<RecordsAccess, 'kind'>,
    logger: IScopedLogger,
    now?: () => number,
  ): NcCalendarEventsStore {
    return new NcCalendarEventsStore({
      kind: records.kind(ncRecordKinds['calendar-events-rules']),
      logger,
      now,
    })
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  load(): Promise<void> {
    return this.locked(() => this.reload())
  }

  private async reload(): Promise<void> {
    try {
      const { records } = await this.kind.query({ limit: 10_000 })
      const next = new Map<string, NcCalendarEventsRule>()
      let skipped = 0
      for (const row of records) {
        const parsed = NcCalendarEventsRuleSchema.safeParse({ ...row.data, id: row.id })
        if (!parsed.success) {
          skipped += 1
          continue
        }
        next.set(row.id, parsed.data)
      }
      this.byId.clear()
      for (const [id, rule] of next) this.byId.set(id, rule)
      if (skipped > 0) {
        this.logger.warn('calendar-events rule rows skipped as malformed', { meta: { skipped } })
      }
    } catch (err) {
      this.logger.warn('calendar-events rules load failed — keeping rules already in memory', {
        meta: { error: String(err), rules: this.byId.size },
      })
    }
    this.logger.debug('calendar-events rules loaded', { meta: { rules: this.byId.size } })
  }

  /** Every rule that is still here: one the calendars took over is not. */
  list(): readonly NcCalendarEventsRule[] {
    return [...this.byId.values()]
      .filter((rule) => rule.handover?.state !== 'moved')
      .toSorted((a, b) => b.updatedAt - a.updatedAt)
  }

  listEnabled(): readonly NcCalendarEventsRule[] {
    return this.list().filter((r) => r.enabled)
  }

  get(ruleId: string): NcCalendarEventsRule | null {
    const rule = this.byId.get(ruleId)
    return rule === undefined || rule.handover?.state === 'moved' ? null : rule
  }

  listForOwner(userId: string): readonly NcCalendarEventsRule[] {
    return this.list().filter((r) => r.ownerUserId === undefined || r.ownerUserId === userId)
  }

  private require(ruleId: string): NcCalendarEventsRule {
    const existing = this.get(ruleId)
    if (existing === null) throw new Error(`calendar-events rule not found: ${ruleId}`)
    return existing
  }

  private requireSettled(ruleId: string): NcCalendarEventsRule {
    const existing = this.require(ruleId)
    if (existing.handover !== undefined) throw new CalendarEventsRuleMovingError(ruleId)
    return existing
  }

  /** Replace only the tags (the `tags` cap's rename/remove, D1054); `[]` clears them. */
  setTags(
    ruleId: string,
    tags: readonly string[],
    tagIds?: readonly string[],
  ): Promise<NcCalendarEventsRule> {
    return this.locked(async () => {
      const patch = { tags: [...tags], ...(tagIds === undefined ? {} : { tagIds: [...tagIds] }) }
      return this.write({
        ...this.requireSettled(ruleId),
        ...patch,
        ...staleIdsDropped(patch),
        updatedAt: this.now(),
      })
    })
  }

  markGenerated(ruleId: string, windowEndMs: number): Promise<NcCalendarEventsRule> {
    return this.locked(async () => {
      const existing = this.requireSettled(ruleId)
      return this.write({
        ...existing,
        generatedAt: Math.max(existing.generatedAt ?? 0, windowEndMs),
      })
    })
  }

  /** From here on this side sends nothing of that rule, over a restart too. */
  freeze(
    ruleId: string,
    sent: Pick<NcCalendarEventsHandover, 'generatedAt' | 'settled'>,
  ): Promise<NcCalendarEventsRule> {
    return this.locked(async () =>
      this.write({
        ...this.requireSettled(ruleId),
        handover: { state: 'frozen', at: this.now(), ...sent },
      }),
    )
  }

  /** The calendars refused the rule and stored nothing: it is sent from here again. */
  release(ruleId: string): Promise<NcCalendarEventsRule> {
    return this.locked(async () => {
      const { handover: _frozen, ...rule } = this.require(ruleId)
      return this.write(rule)
    })
  }

  /** The calendars have the rule. Switched off too, so an older version of this addon sends none. */
  markMoved(ruleId: string): Promise<NcCalendarEventsRule> {
    return this.locked(async () =>
      this.write({
        ...this.require(ruleId),
        enabled: false,
        handover: { state: 'moved', at: this.now() },
      }),
    )
  }

  /**
   * Idempotent delete — unknown ids are a no-op in RAM, still attempted on disk.
   * Throws on a failed durable delete (an operator just pressed a button to remove), and for a
   * rule being handed over: the calendars may have it already.
   */
  delete(ruleId: string): Promise<void> {
    return this.locked(async () => {
      const existing = this.byId.get(ruleId)
      if (existing?.handover !== undefined) throw new CalendarEventsRuleMovingError(ruleId)
      this.byId.delete(ruleId)
      try {
        await this.kind.delete(ruleId)
      } catch (err) {
        this.logger.warn('calendar-events rule durable delete failed', {
          meta: { ruleId, error: err instanceof Error ? err.message : String(err) },
        })
        throw err instanceof Error ? err : new Error(String(err))
      }
    })
  }

  private async write(rule: NcCalendarEventsRule): Promise<NcCalendarEventsRule> {
    const { tags, tagIds, ...untagged } = rule
    const validated = NcCalendarEventsRuleSchema.parse({ ...untagged, ...storedTags(tags, tagIds) })
    const { id, ...body } = validated
    await this.kind.put({ id, data: body })
    this.byId.set(id, validated)
    return validated
  }
}
