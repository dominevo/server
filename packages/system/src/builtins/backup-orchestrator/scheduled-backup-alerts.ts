/**
 * The operator-facing alert of a SCHEDULED backup that did not fully land.
 *
 * A nightly run fails with nobody watching: the log line and the schedule's
 * `lastError` are read only by someone who goes looking, and a stalled build
 * went unnoticed for days. The alert is keyed by schedule, so a failure on the
 * next night REPLACES the previous one instead of stacking, and the next clean
 * run closes it.
 *
 * An alert that cannot be raised or closed is logged and swallowed: it must
 * never fail, or hide, the backup result it reports on.
 */

import type { Alert } from '@dominevo/types'

/** What one finished scheduled run looked like, as far as an operator cares. */
export interface ScheduledBackupOutcome {
  readonly scheduleId: string
  readonly label: string
  /** The whole run failed (nothing landed anywhere): why, as the error holds it. */
  readonly error?: string
  /** Destinations that refused while at least one other accepted the archive. */
  readonly failedDestinationIds: readonly string[]
  /** When the last GOOD backup of this schedule finished (ms-epoch), before this run. */
  readonly lastGoodAt?: number
  /** The schedule carried a `lastError` into this run: an alert may still be open. */
  readonly hadFailure: boolean
}

export interface ScheduledBackupAlertsIo {
  raise(alert: Alert): Promise<void>
  clear(alertId: string): Promise<void>
  log(message: string, options: { meta: Record<string, unknown> }): void
  now(): number
}

/** Longest error text an alert carries; the full text stays in the log and the schedule. */
const REASON_MAX_CHARS = 240

export const scheduledBackupAlertId = (scheduleId: string): string =>
  `backup-schedule-failed:${scheduleId}`

function shortReason(error: string): string {
  const oneLine = error.replace(/\s+/g, ' ').trim()
  return oneLine.length <= REASON_MAX_CHARS ? oneLine : `${oneLine.slice(0, REASON_MAX_CHARS)}…`
}

function lastGoodText(lastGoodAt: number | undefined): string {
  return lastGoodAt === undefined
    ? 'No good backup of this schedule is on record.'
    : `Last good backup: ${new Date(lastGoodAt).toISOString()}.`
}

export class ScheduledBackupAlerts {
  private readonly raised = new Set<string>()

  constructor(private readonly io: ScheduledBackupAlertsIo) {}

  async report(outcome: ScheduledBackupOutcome): Promise<void> {
    const id = scheduledBackupAlertId(outcome.scheduleId)
    const failed = outcome.error !== undefined || outcome.failedDestinationIds.length > 0
    try {
      if (failed) {
        await this.io.raise(this.build(id, outcome))
        this.raised.add(outcome.scheduleId)
      } else if (this.raised.has(outcome.scheduleId) || outcome.hadFailure) {
        await this.io.clear(id)
        this.raised.delete(outcome.scheduleId)
      }
    } catch (err) {
      this.io.log('scheduled backup: the alert could not be updated', {
        meta: {
          scheduleId: outcome.scheduleId,
          label: outcome.label,
          error: err instanceof Error ? err.message : String(err),
        },
      })
    }
  }

  private build(id: string, outcome: ScheduledBackupOutcome): Alert {
    const now = this.io.now()
    const partial = outcome.error === undefined
    const reason = partial
      ? `Destinations that refused the archive: ${outcome.failedDestinationIds.join(', ')}.`
      : `Reason: ${shortReason(outcome.error ?? '')}`
    return {
      id,
      category: 'backup',
      severity: partial ? 'warning' : 'error',
      title: partial
        ? `Scheduled backup "${outcome.label}" reached only some destinations`
        : `Scheduled backup "${outcome.label}" failed`,
      message: `${reason} ${lastGoodText(outcome.lastGoodAt)}`,
      status: 'active',
      read: false,
      createdAt: now,
      updatedAt: now,
      source: { type: 'backup-schedule', id: outcome.scheduleId },
      metadata: {
        scheduleId: outcome.scheduleId,
        failedDestinationIds: [...outcome.failedDestinationIds],
        ...(outcome.lastGoodAt !== undefined ? { lastGoodAt: outcome.lastGoodAt } : {}),
      },
    }
  }
}
