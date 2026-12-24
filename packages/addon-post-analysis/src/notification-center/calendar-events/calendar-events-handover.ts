/**
 * The one-release hand-over of the calendar digests to the calendars builtin (planning#1452).
 *
 * One rule at a time: FREEZE it here, with what was already sent, ASK the calendars to take it,
 * then mark it moved. Once frozen a rule is sent by nobody here until an ANSWER comes: taken over
 * (then the calendars send it) or refused (then nothing was stored there and this side goes on).
 * No answer is not an answer: the rule stays frozen and is asked again, and the calendars answer
 * "already" when they have it. So a crash at any point neither repeats a window nor loses one; a
 * window that closes meanwhile is sent by whoever has the rule, within its 36 hours.
 */
import type {
  CalendarDigestAdoptInput,
  CalendarDigestAdoptOutput,
  IScopedLogger,
} from '@dominevo/types'
import type { NcOutbox } from '../outbox.js'
import { outboxEntryId } from '../outbox-key.js'
import { NC_SYSTEM_DEVICE_ID } from '../rule-engine.js'
import type { ClosedWindow } from '../timelapse/window-bounds.js'
import { calendarEventsRecordId } from './calendar-events-delivery.js'
import type { NcCalendarEventsHandover, NcCalendarEventsRule } from './calendar-events-rule.js'
import type { NcCalendarEventsStore } from './calendar-events-store.js'

/** How long a refused rule is sent from here before the calendars are asked again. */
export const HANDOVER_REFUSED_RETRY_MS: number = 60 * 60_000
/** What the calendars take: the limits of a digest there. */
const MAX_TARGETS = 20
const MAX_ID_LENGTH = 150

export interface CalendarDigestAdoptPort {
  /** Whether something on this hub takes digests over. A throw: not known now. */
  readonly available: () => Promise<boolean>
  readonly adopt: (rule: CalendarDigestAdoptInput) => Promise<CalendarDigestAdoptOutput>
}

export interface CalendarEventsHandoverDeps {
  readonly store: Pick<NcCalendarEventsStore, 'freeze' | 'release' | 'markMoved'>
  readonly outbox: Pick<NcOutbox, 'readRowState'>
  readonly port: CalendarDigestAdoptPort
  /** Whether the hub has its own wording for the digests, which the calendars do not use. */
  readonly ownWording: () => boolean
  readonly logger: IScopedLogger
  readonly now: () => number
}

/** Who sends the rule now: this side, or not this side. */
export type HandoverOutcome = 'ours' | 'theirs'

/** What of the rule the calendars cannot carry, in words; `null` = all of it fits. */
export function whyNotMovable(rule: NcCalendarEventsRule, ownWording: boolean): string | null {
  const { template, targetOverrides, targets } = rule
  if ((template?.title ?? '') !== '' || (template?.body ?? '') !== '') return 'it has its own text'
  if ((rule.tags ?? []).length > 0 || (rule.tagIds ?? []).length > 0) return 'it has tags'
  if (Object.keys(targetOverrides ?? {}).length > 0) return 'it has settings for single targets'
  if (targets.some((target) => Object.keys(target.params ?? {}).length > 0)) {
    return 'it has settings for single targets'
  }
  if (rule.schedule.modes !== undefined) return 'its schedule depends on the season or on holidays'
  if (ownWording) return 'the hub has its own wording for calendar digests'
  if (new Set(targets.map((target) => target.targetId)).size > MAX_TARGETS) {
    return `it sends to more than ${String(MAX_TARGETS)} targets`
  }
  if (rule.id.length > MAX_ID_LENGTH) return 'its id is too long'
  return null
}

export function adoptInputOf(rule: NcCalendarEventsRule): CalendarDigestAdoptInput {
  const { generatedAt, settled } = rule.handover ?? {}
  return {
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    ownerUserId: rule.ownerUserId ?? rule.createdBy,
    config: {
      ...(rule.calendars !== undefined ? { calendars: rule.calendars } : {}),
      ...(rule.calendarsExclude !== undefined ? { calendarsExclude: rule.calendarsExclude } : {}),
      horizonDays: rule.horizonDays,
      deliverEmpty: rule.deliverEmpty,
      schedule: rule.schedule,
      targetIds: [...new Set(rule.targets.map((target) => target.targetId))],
      priority: rule.priority,
    },
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
    ...(generatedAt !== undefined ? { generatedAt } : {}),
    ...(settled !== undefined ? { settled } : {}),
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export class CalendarEventsHandover {
  private readonly refused = new Map<string, { readonly reason: string; readonly atMs: number }>()
  private readonly logged = new Set<string>()

  constructor(private readonly deps: CalendarEventsHandoverDeps) {}

  /** Why that rule is still here, for the list; `null` = it moves on a next tick. */
  reasonFor(rule: NcCalendarEventsRule): string | null {
    return whyNotMovable(rule, this.deps.ownWording()) ?? this.refused.get(rule.id)?.reason ?? null
  }

  /** One step for one rule. `window` is its last closed one. Never throws. */
  async run(rule: NcCalendarEventsRule, window: ClosedWindow | null): Promise<HandoverOutcome> {
    if (rule.handover !== undefined) return this.ask(rule)
    const why = whyNotMovable(rule, this.deps.ownWording())
    if (why !== null) {
      this.logOnce(`${rule.id}:${why}`, 'calendar digest stays in the notification centre', {
        ruleId: rule.id,
        why,
      })
      return 'ours'
    }
    const refused = this.refused.get(rule.id)
    if (refused !== undefined && this.deps.now() - refused.atMs < HANDOVER_REFUSED_RETRY_MS) {
      return 'ours'
    }
    let sent: Pick<NcCalendarEventsHandover, 'generatedAt' | 'settled'>
    try {
      if (!(await this.deps.port.available())) return 'ours'
      sent = await this.sentOf(rule, window)
    } catch (err: unknown) {
      // Nothing was changed yet: the rule is simply not handed over now.
      this.logOnce(`${rule.id}:not-started`, 'calendar digest hand-over not started', {
        ruleId: rule.id,
        error: messageOf(err),
      })
      return 'ours'
    }
    try {
      return await this.ask(await this.deps.store.freeze(rule.id, sent))
    } catch (err: unknown) {
      // The stored row may be frozen or not: nothing is sent before it is known.
      this.deps.logger.warn('calendar digest could not be frozen for its hand-over', {
        meta: { ruleId: rule.id, error: messageOf(err) },
      })
      return 'theirs'
    }
  }

  /** What this side is done with: the rule's own note, and what the outbox holds for the window. */
  private async sentOf(
    rule: NcCalendarEventsRule,
    window: ClosedWindow | null,
  ): Promise<Pick<NcCalendarEventsHandover, 'generatedAt' | 'settled'>> {
    const noted = rule.generatedAt !== undefined ? { generatedAt: rule.generatedAt } : {}
    if (window === null || (rule.generatedAt ?? 0) >= window.endMs) return noted
    const targetIds = [...new Set(rule.targets.map((target) => target.targetId))]
    const queued: string[] = []
    for (const targetId of targetIds) {
      const row = await this.deps.outbox.readRowState(
        outboxEntryId({
          ruleId: rule.id,
          targetId,
          deviceId: NC_SYSTEM_DEVICE_ID,
          recordKind: 'calendar-events',
          recordId: calendarEventsRecordId(rule.id, window.endMs),
          payload: { subject: { timestamp: window.endMs } },
        }),
      )
      if (row.state !== 'missing') queued.push(targetId)
    }
    if (queued.length === 0) return noted
    if (queued.length === targetIds.length) return { generatedAt: window.endMs }
    return { ...noted, settled: { windowEndMs: window.endMs, targetIds: queued } }
  }

  private async ask(rule: NcCalendarEventsRule): Promise<HandoverOutcome> {
    const { store, port, logger } = this.deps
    const ruleId = rule.id
    try {
      if (!(await port.available())) {
        this.logOnce(`${ruleId}:absent`, 'calendar digest waits: the calendars are not running', {
          ruleId,
        })
        return 'theirs'
      }
      const answer = await port.adopt(adoptInputOf(rule))
      if (answer.status === 'refused') {
        await store.release(ruleId)
        const reason = answer.reason ?? 'the calendars refused it'
        this.refused.set(ruleId, { reason, atMs: this.deps.now() })
        logger.warn('calendar digest stays in the notification centre: not taken over', {
          meta: { ruleId, reason },
        })
        return 'ours'
      }
      await store.markMoved(ruleId)
      this.refused.delete(ruleId)
      logger.info('calendar digest moved to the calendars', {
        meta: { ruleId, status: answer.status },
      })
    } catch (err: unknown) {
      this.logOnce(`${ruleId}:unanswered`, 'calendar digest hand-over not answered; asked again', {
        ruleId,
        error: messageOf(err),
      })
    }
    return 'theirs'
  }

  private logOnce(key: string, message: string, meta: Record<string, unknown>): void {
    if (this.logged.has(key)) return
    this.logged.add(key)
    this.deps.logger.warn(message, { meta })
  }
}
