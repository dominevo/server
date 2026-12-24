/**
 * Calendar-events producer — at a closed schedule window, list upcoming
 * events for the selected calendars and enqueue one outbox row per target.
 *
 * The owner must exist, be enabled and still see the calendars, as on the calendars' side
 * (planning#1504): a digest that cannot move there, or not yet, is no way around it. Without that
 * the window is closed unsent and the rule stays; an access that cannot be read leaves it owed.
 */

import {
  calendarAccessOf,
  type CalendarEvent,
  type CalendarPerson,
  type IScopedLogger,
  type TimeSite,
} from '@dominevo/types'
import { EnqueueRetry, type EnqueueSettle, enqueueRetryKey } from '../enqueue-retry.js'
import type { NcOutbox } from '../outbox.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { ClosedWindow } from '../timelapse/window-bounds.js'
import { findLastClosedWindow } from '../timelapse/window-bounds.js'
import { buildCalendarEventsOutboxInputs } from './calendar-events-delivery.js'
import type { CalendarEventsHandover } from './calendar-events-handover.js'
import type { NcCalendarEventsRule } from './calendar-events-rule.js'
import { expandCalendarScope } from './calendar-events-selection.js'
import type { NcCalendarEventsStore } from './calendar-events-store.js'
import { calendarEventsWindow } from './calendar-events-window.js'

/** How far back a closed schedule window may still be owed. */
const CALENDAR_EVENTS_LOOKBACK_MS = 36 * 60 * 60 * 1000

/** A listed calendar; `readBlocked` present means its events cannot be read now (planning#1474). */
export interface CalendarEventsListed {
  readonly id: string
  readonly readBlocked?: { readonly reason: string }
}

export interface CalendarEventsListPort {
  listCalendars: () => Promise<readonly CalendarEventsListed[]>
  listEvents: (input: {
    readonly calendarIds: readonly string[]
    readonly startMs: number
    readonly endMs: number
  }) => Promise<readonly CalendarEvent[]>
}

export interface NcCalendarEventsProducerDeps {
  readonly store: NcCalendarEventsStore
  readonly outbox: NcOutbox
  readonly calendars: CalendarEventsListPort
  /** Everybody and whether they may see the calendars NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly CalendarPerson[]>
  readonly texts: NcTextCatalog
  readonly logger: IScopedLogger
  readonly now?: () => number
  /** Absent = no rule is handed over (planning#1452). */
  readonly handover?: Pick<CalendarEventsHandover, 'run'>
  /** The site whose season / holiday a schedule's `modes` clause reads (planning#1137). */
  readonly scheduleSite?: () => TimeSite | undefined
}

export interface NcCalendarEventsTickReport {
  readonly examined: number
  readonly sent: number
  readonly empty: number
  readonly skipped: number
  readonly failed: number
}

export class NcCalendarEventsProducer {
  private inFlight = false
  /** `rule:windowEnd` keys whose unreadable calendars were already logged: once per window, not per tick. */
  private readonly loggedBlocked = new Set<string>()
  /** The same, for windows owed because the access of the owner cannot be read. */
  private readonly loggedOwner = new Set<string>()
  private readonly retry = new EnqueueRetry(() => this.deps.now?.() ?? Date.now())
  private readonly now: () => number

  constructor(private readonly deps: NcCalendarEventsProducerDeps) {
    this.now = deps.now ?? ((): number => Date.now())
  }

  async tick(): Promise<NcCalendarEventsTickReport> {
    if (this.inFlight) {
      return { examined: 0, sent: 0, empty: 0, skipped: 0, failed: 0 }
    }
    this.inFlight = true
    const report = { examined: 0, sent: 0, empty: 0, skipped: 0, failed: 0 }
    try {
      const rules = await this.oursToSend()
      this.retry.retain(
        rules.map((rule) => rule.id),
        this.deps.logger,
      )
      for (const rule of rules) {
        report.examined += 1
        try {
          const outcome = await this.runRule(rule)
          if (outcome === 'sent') report.sent += 1
          else if (outcome === 'empty') report.empty += 1
          else if (outcome === 'failed') report.failed += 1
          else report.skipped += 1
        } catch (err) {
          report.failed += 1
          this.deps.logger.warn('calendar-events rule failed', {
            meta: {
              ruleId: rule.id,
              error: err instanceof Error ? err.message : String(err),
            },
          })
        }
      }
      return report
    } finally {
      this.inFlight = false
    }
  }

  private closedWindow(rule: NcCalendarEventsRule): ClosedWindow | null {
    return findLastClosedWindow({
      schedule: rule.schedule,
      nowMs: this.now(),
      lookbackMs: CALENDAR_EVENTS_LOOKBACK_MS,
      site: this.deps.scheduleSite?.(),
    })
  }

  /**
   * The rules this side sends now. Handing over runs INSIDE the tick, before anything is sent, so
   * a rule is never frozen while its digest is being queued. A rule released again is read anew.
   */
  private async oursToSend(): Promise<readonly NcCalendarEventsRule[]> {
    const { store, handover } = this.deps
    if (handover === undefined) return store.listEnabled()
    const ours = new Set<string>()
    for (const rule of store.list()) {
      const outcome = await handover.run(rule, this.closedWindow(rule))
      if (outcome === 'ours') ours.add(rule.id)
    }
    return store.listEnabled().filter((rule) => ours.has(rule.id) && rule.handover === undefined)
  }

  /** Whether the owner may be sent this digest now; what cannot be known leaves the window owed. */
  private async ownerVerdict(
    rule: NcCalendarEventsRule,
    windowEndMs: number,
  ): Promise<'send' | 'close' | 'owed'> {
    const { logger, people, store } = this.deps
    const ownerUserId = rule.ownerUserId ?? rule.createdBy
    const meta = { ruleId: rule.id, ownerUserId, windowEndMs }
    let access: ReturnType<typeof calendarAccessOf> = 'unknown'
    let error: string | undefined
    try {
      access = calendarAccessOf(await people(), ownerUserId)
    } catch (err: unknown) {
      error = err instanceof Error ? err.message : String(err)
    }
    if (access === 'allowed') return 'send'
    if (access === 'unknown') {
      const key = `${rule.id}:${String(windowEndMs)}`
      if (!this.loggedOwner.has(key)) {
        this.loggedOwner.add(key)
        logger.warn('calendar-events: the access of the owner cannot be read; it stays owed', {
          meta: { ...meta, error },
        })
      }
      return 'owed'
    }
    await store.markGenerated(rule.id, windowEndMs)
    logger.warn('calendar-events: not sent, its owner may not see the calendars', {
      meta: { ...meta, access },
    })
    return 'close'
  }

  private async runRule(
    rule: NcCalendarEventsRule,
  ): Promise<'sent' | 'empty' | 'skipped' | 'failed'> {
    const nowMs = this.now()
    const scheduleWindow = this.closedWindow(rule)
    if (scheduleWindow === null) return 'skipped'
    if ((rule.generatedAt ?? 0) >= scheduleWindow.endMs) return 'skipped'
    if ((await this.ownerVerdict(rule, scheduleWindow.endMs)) !== 'send') return 'skipped'

    const known = await this.deps.calendars.listCalendars()
    const scope = { calendars: rule.calendars, calendarsExclude: rule.calendarsExclude }
    // A listed calendar that cannot be read yields NO events, which is not "no events": it is
    // left out of the digest (as it was when the list dropped it) and named in the log.
    const readable = known.filter((c) => c.readBlocked === undefined)
    const calendarIds = expandCalendarScope(
      scope,
      readable.map((c) => c.id),
    )
    const skipped = expandCalendarScope(
      scope,
      known.filter((c) => c.readBlocked !== undefined).map((c) => c.id),
    )
    if (skipped.length > 0) {
      const key = `${rule.id}:${scheduleWindow.endMs}`
      if (!this.loggedBlocked.has(key)) {
        this.loggedBlocked.add(key)
        this.deps.logger.warn('calendar-events: calendars in scope cannot be read, left out', {
          meta: { ruleId: rule.id, calendarIds: skipped, windowEndMs: scheduleWindow.endMs },
        })
      }
      // Every calendar in scope is blocked: this is not an empty horizon. The window stays owed
      // and a later tick within the lookback retries it.
      if (calendarIds.length === 0) {
        return 'skipped'
      }
    }
    if (calendarIds.length === 0) {
      this.deps.logger.info('calendar-events: no calendars in scope', {
        meta: { ruleId: rule.id },
      })
      if (!rule.deliverEmpty) {
        await this.deps.store.markGenerated(rule.id, scheduleWindow.endMs)
        return 'empty'
      }
    }

    const eventWindow = calendarEventsWindow(nowMs, rule.horizonDays)
    const events =
      calendarIds.length === 0
        ? []
        : await this.deps.calendars.listEvents({
            calendarIds,
            startMs: eventWindow.startMs,
            endMs: eventWindow.endMs,
          })

    if (events.length === 0 && !rule.deliverEmpty) {
      this.deps.logger.info('calendar-events: empty horizon, not delivering', {
        meta: { ruleId: rule.id, horizonDays: eventWindow.horizonDays },
      })
      await this.deps.store.markGenerated(rule.id, scheduleWindow.endMs)
      return 'empty'
    }

    const sorted = [...events].toSorted((a, b) => a.startMs - b.startMs)
    const settled = await this.enqueue(rule, scheduleWindow, eventWindow, calendarIds, sorted)
    if (!settled.done) return 'failed'
    await this.deps.store.markGenerated(rule.id, scheduleWindow.endMs)
    return settled.gaveUp ? 'failed' : 'sent'
  }

  private async enqueue(
    rule: NcCalendarEventsRule,
    scheduleWindow: ClosedWindow,
    eventWindow: { readonly startMs: number; readonly endMs: number; readonly horizonDays: number },
    calendarIds: readonly string[],
    events: readonly CalendarEvent[],
  ): Promise<EnqueueSettle> {
    const inputs = buildCalendarEventsOutboxInputs({
      texts: this.deps.texts,
      ruleId: rule.id,
      ruleName: rule.name,
      scheduleWindow,
      eventWindow: { startMs: eventWindow.startMs, endMs: eventWindow.endMs },
      horizonDays: eventWindow.horizonDays,
      events,
      calendarIds,
      targets: rule.targets,
      priority: rule.priority,
      ...(rule.targetOverrides !== undefined ? { targetOverrides: rule.targetOverrides } : {}),
      logger: this.deps.logger,
      site: this.deps.scheduleSite?.(),
      ...(rule.template !== undefined ? { template: rule.template } : {}),
    })
    // `NcOutbox.enqueue` takes a BATCH — a single row is not iterable, and the
    // per-row loop here threw `inputs is not iterable` on every tick of rule
    // `9193e1f0-…` (AbfallNavi + the Example family) from 2026-10-05 14:42 onward.
    const result = await this.deps.outbox.enqueue(inputs)
    const settled = this.retry.settle(
      enqueueRetryKey(rule, scheduleWindow.endMs),
      inputs,
      result,
      this.deps.logger,
      undefined,
      { ruleId: rule.id, windowEndMs: scheduleWindow.endMs },
    )
    if (!settled.done || settled.gaveUp) return settled
    this.deps.logger.info('calendar-events delivered', {
      meta: {
        ruleId: rule.id,
        events: events.length,
        targets: inputs.length,
        windowEndMs: scheduleWindow.endMs,
      },
    })
    return settled
  }
}
