/**
 * Device-report producer — at a closed schedule window, read the device's
 * recorded history over the last N hours and enqueue one outbox row per target.
 *
 * Gates, in order: the window must be closed and not yet delivered; the history
 * LISTING must answer (a failed one keeps the window owed — nothing is stamped,
 * the next tick retries within the lookback); and at least one line must carry a
 * number (D391: a report of nothing is not sent, and the reason is logged).
 */

import type { IScopedLogger } from '@dominevo/types'
import type { NcOutbox } from '../outbox.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { ClosedWindow } from '../timelapse/window-bounds.js'
import { findLastClosedWindow } from '../timelapse/window-bounds.js'
import { buildDeviceReportOutboxInputs } from './device-report-delivery.js'
import {
  type DeviceReportHistoryPort,
  deviceReportWindow,
  type EnergyReport,
  readEnergyReport,
  reportHasValue,
} from './device-report-read.js'
import type { NcDeviceReportRule } from './device-report-rule.js'
import type { NcDeviceReportStore } from './device-report-store.js'

/** How far back a closed schedule window may still be owed. */
const DEVICE_REPORT_LOOKBACK_MS = 36 * 60 * 60 * 1000

/** What the producer needs of the rule store: the enabled rules and the delivered-window stamp. */
export type DeviceReportRuleSource = Pick<NcDeviceReportStore, 'listEnabled' | 'markGenerated'>

export interface NcDeviceReportProducerDeps {
  readonly store: DeviceReportRuleSource
  readonly outbox: Pick<NcOutbox, 'enqueue'>
  readonly history: DeviceReportHistoryPort
  readonly texts: NcTextCatalog
  /** The device's display name, or null when the directory does not know it. */
  readonly deviceName: (deviceId: number) => string | null
  readonly logger: IScopedLogger
  readonly now?: () => number
}

export interface NcDeviceReportTickReport {
  readonly examined: number
  readonly sent: number
  /** Nothing to say: no line carried a number. */
  readonly empty: number
  readonly skipped: number
  readonly failed: number
}

type RunOutcome = 'sent' | 'empty' | 'skipped'

export class NcDeviceReportProducer {
  private inFlight = false
  private readonly now: () => number
  /** Windows whose failed read was already logged — a retry per tick must not log per tick. */
  private readonly warnedFailures = new Set<string>()

  constructor(private readonly deps: NcDeviceReportProducerDeps) {
    this.now = deps.now ?? ((): number => Date.now())
  }

  async tick(): Promise<NcDeviceReportTickReport> {
    if (this.inFlight) return { examined: 0, sent: 0, empty: 0, skipped: 0, failed: 0 }
    this.inFlight = true
    const report = { examined: 0, sent: 0, empty: 0, skipped: 0, failed: 0 }
    try {
      for (const rule of this.deps.store.listEnabled()) {
        report.examined += 1
        try {
          const outcome = await this.runRule(rule)
          if (outcome === 'sent') report.sent += 1
          else if (outcome === 'empty') report.empty += 1
          else report.skipped += 1
        } catch (err) {
          report.failed += 1
          this.deps.logger.warn('device-report rule failed', {
            tags: { deviceId: rule.deviceId },
            meta: { ruleId: rule.id, error: err instanceof Error ? err.message : String(err) },
          })
        }
      }
      return report
    } finally {
      this.inFlight = false
    }
  }

  private async runRule(rule: NcDeviceReportRule): Promise<RunOutcome> {
    const scheduleWindow = findLastClosedWindow({
      schedule: rule.schedule,
      nowMs: this.now(),
      lookbackMs: DEVICE_REPORT_LOOKBACK_MS,
    })
    if (scheduleWindow === null) return 'skipped'
    if ((rule.generatedAt ?? 0) >= scheduleWindow.endMs) return 'skipped'

    // A failed listing throws out of here: no stamp, the next tick tries again.
    const report = await readEnergyReport(
      this.deps.history,
      rule.deviceId,
      deviceReportWindow(scheduleWindow.endMs, rule.windowHours),
    )
    if (!reportHasValue(report)) return this.nothingToSay(rule, scheduleWindow, report)

    await this.enqueue(rule, scheduleWindow, report)
    await this.deps.store.markGenerated(rule.id, scheduleWindow.endMs)
    return 'sent'
  }

  /**
   * Every line was absent or unreadable. When some read THREW the history may be
   * back next tick, so the window stays owed (warned once per window); when the
   * device simply records nothing in it, the window is settled.
   */
  private async nothingToSay(
    rule: NcDeviceReportRule,
    scheduleWindow: ClosedWindow,
    report: EnergyReport,
  ): Promise<'empty'> {
    const meta = {
      ruleId: rule.id,
      windowEndMs: scheduleWindow.endMs,
      windowHours: rule.windowHours,
      failedReads: report.failedReads,
    }
    if (report.failedReads > 0) {
      const windowKey = `${rule.id}:${scheduleWindow.endMs}`
      if (!this.warnedFailures.has(windowKey)) {
        this.warnedFailures.add(windowKey)
        this.deps.logger.warn(
          'device-report: every history read failed, not delivering — retrying',
          {
            tags: { deviceId: rule.deviceId },
            meta,
          },
        )
      }
      return 'empty'
    }
    this.deps.logger.info('device-report: no value in the window, not delivering', {
      tags: { deviceId: rule.deviceId },
      meta,
    })
    await this.deps.store.markGenerated(rule.id, scheduleWindow.endMs)
    return 'empty'
  }

  private async enqueue(
    rule: NcDeviceReportRule,
    scheduleWindow: ClosedWindow,
    report: EnergyReport,
  ): Promise<void> {
    const inputs = buildDeviceReportOutboxInputs({
      texts: this.deps.texts,
      ruleId: rule.id,
      ruleName: rule.name,
      deviceId: rule.deviceId,
      deviceName: this.deps.deviceName(rule.deviceId) ?? `#${String(rule.deviceId)}`,
      scheduleWindow,
      windowHours: rule.windowHours,
      report,
      targets: rule.targets,
      priority: rule.priority,
      ...(rule.targetOverrides !== undefined ? { targetOverrides: rule.targetOverrides } : {}),
      logger: this.deps.logger,
      ...(rule.template !== undefined ? { template: rule.template } : {}),
    })
    await this.deps.outbox.enqueue(inputs)
    this.deps.logger.info('device-report delivered', {
      tags: { deviceId: rule.deviceId },
      meta: {
        ruleId: rule.id,
        targets: inputs.length,
        windowEndMs: scheduleWindow.endMs,
        failedReads: report.failedReads,
      },
    })
  }
}
