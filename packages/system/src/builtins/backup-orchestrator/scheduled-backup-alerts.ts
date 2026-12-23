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

/**
 * Why a whole run failed, as a KIND. The raw error (a host, a share path, an
 * account) stays in the log and on the schedule; the alert never carries it.
 */
export type ScheduledBackupFailureKind = 'stalled' | 'no-destination' | 'other'

const FAILURE_TEXT: Readonly<Record<ScheduledBackupFailureKind, string>> = {
  stalled: 'The archive build stopped making progress and was aborted.',
  'no-destination': 'No destination accepted the archive.',
  other: 'The run failed; the hub log has the details.',
}

/**
 * What one finished scheduled run looked like. A cancelled or skipped run is
 * never reported here: it neither raises nor closes anything.
 */
export interface ScheduledBackupOutcome {
  readonly scheduleId: string
  readonly label: string
  /** The whole run failed (nothing landed anywhere). */
  readonly failure?: ScheduledBackupFailureKind
  /** Destinations that refused while at least one other accepted the archive, by display name. */
  readonly failedDestinations: readonly string[]
  /** When the last GOOD backup of this schedule finished (ms-epoch), before this run. */
  readonly lastGoodAt?: number
}

export interface ScheduledBackupAlertsIo {
  raise(alert: Alert): Promise<void>
  /** Close the schedule's alert if one is open; a no-op otherwise. */
  clear(alertId: string): Promise<void>
  log(message: string, options: { meta: Record<string, unknown> }): void
  now(): number
}

export const scheduledBackupAlertId = (scheduleId: string): string =>
  `backup-schedule-failed:${scheduleId}`

function lastGoodText(lastGoodAt: number | undefined): string {
  return lastGoodAt === undefined
    ? 'No good backup of this schedule is on record.'
    : `Last good backup: ${new Date(lastGoodAt).toISOString()}.`
}

export class ScheduledBackupAlerts {
  constructor(private readonly io: ScheduledBackupAlertsIo) {}

  /**
   * A clean run closes the schedule's alert whatever this process remembers
   * (a restart, or a partial run that left no `lastError`, must not strand it).
   */
  async report(outcome: ScheduledBackupOutcome): Promise<void> {
    const id = scheduledBackupAlertId(outcome.scheduleId)
    const failed = outcome.failure !== undefined || outcome.failedDestinations.length > 0
    try {
      if (failed) await this.io.raise(this.build(id, outcome))
      else await this.io.clear(id)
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
    const names = outcome.failedDestinations.join(', ')
    const partial = outcome.failure === undefined
    const reason = partial
      ? `Destinations that refused the archive: ${names}.`
      : FAILURE_TEXT[outcome.failure ?? 'other']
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
        ...(outcome.lastGoodAt !== undefined ? { lastGoodAt: outcome.lastGoodAt } : {}),
      },
    }
  }
}
