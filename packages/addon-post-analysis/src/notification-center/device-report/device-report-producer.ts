/**
 * Device-report producer — at a closed schedule window, read the device's
 * recorded history over the last N hours and enqueue one outbox row per target.
 *
 * Gates, in order: the window must be closed and not yet delivered; the history
 * LISTING must answer (a failed one keeps the window owed — nothing is stamped,
 * the next tick retries within the lookback); and at least one line must carry a
 * number (D391: a report of nothing is not sent, and the reason is logged).
 */

import {
  EnergySystemStatusSchema,
  type EnergySystemStatus,
  errMsg,
  type IScopedLogger,
  sunTimes,
  type TimeSite,
  keepInFrontMinOf,
} from '@dominevo/types'
import { EnqueueRetry, type EnqueueSettle, enqueueRetryKey } from '../enqueue-retry.js'
import type { NcOutbox, NcOutboxEnqueueInput } from '../outbox.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { ClosedWindow } from '../timelapse/window-bounds.js'
import { findLastClosedWindow } from '../timelapse/window-bounds.js'
import { withinMs } from '../within-ms.js'
import { buildEnergyChartInput, renderEnergyChartPng } from './device-report-chart.js'
import type { DeviceReportChartPublisher } from './device-report-chart-publisher.js'
import type { EnergyChartInput } from './device-report-chart-svg.js'
import {
  buildDeviceReportOutboxInputs,
  type DeviceReportChartRef,
} from './device-report-delivery.js'
import {
  type DeviceReportHistoryPort,
  deviceReportWindow,
  type EnergyReport,
  readEnergyReport,
  readEnergyWindow,
  reportHasValue,
} from './device-report-read.js'
import type { ReportEvidence } from './device-report-proof.js'
import type { NcDeviceReportRule } from './device-report-rule.js'
import type { NcDeviceReportStore } from './device-report-store.js'
import { DEVICE_REPORT_KIND_ID } from '../rule-source/device-report-kinds.js'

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
  /** The system as it answers now (`energy-system`), read once per report; null = it never answered. */
  readonly liveReading?: (deviceId: number) => Promise<unknown>
  /** Where the hub is: after its own sunset a silent sun gives 0. */
  readonly site?: () => TimeSite | undefined
  /** The zone of the site: the hours of a report are told in it. Absent = the rule's own. */
  readonly timeZone?: () => string | undefined
  /**
   * `NcArtifactPlane.publishIndexed` — files the PNG on the retained shelf and mints
   * the signed link a notifier backend fetches. Asked at every report: the plane is served after
   * the producer is built. None (a node with no artifact plane) = no chart, text only.
   */
  readonly chartPublisher?: () => DeviceReportChartPublisher | undefined
  /** SVG → PNG. Injected so a render failure is specified; defaults to `sharp`. */
  readonly renderChart?: (input: EnergyChartInput) => Promise<Uint8Array>
}

const CHART_MIME = 'image/png'
const CHART_NAME = 'energy-summary.png'

export interface NcDeviceReportTickReport {
  readonly examined: number
  readonly sent: number
  /** Nothing to say: no line carried a number. */
  readonly empty: number
  readonly skipped: number
  readonly failed: number
}

type RunOutcome = 'sent' | 'empty' | 'skipped' | 'failed'

/** The live reading comes from the hub's memory: past this the report goes on without it. */
const LIVE_WAIT_MS = 2_000
const DAY_MS = 24 * 3_600_000

/** Whether the sun is down at the site. The day is the one of the site's own noon, not of UTC's. */
function darkAt({ lat, lon }: TimeSite): (t: number) => boolean {
  return (t) => {
    const day = sunTimes(lat, lon, new Date(t + (lon / 360) * DAY_MS))
    return day !== null && (t < day.rise || t >= day.set)
  }
}

export class NcDeviceReportProducer {
  private inFlight = false
  private readonly retry = new EnqueueRetry(() => this.deps.now?.() ?? Date.now())
  private readonly now: () => number
  /** Windows whose failed read was already logged — a retry per tick must not log per tick. */
  private readonly warnedFailures = new Set<string>()
  /** Devices whose live reading failed last time: warned once, until it answers again. */
  private readonly failedLive = new Set<number>()

  constructor(private readonly deps: NcDeviceReportProducerDeps) {
    this.now = deps.now ?? ((): number => Date.now())
  }

  async tick(): Promise<NcDeviceReportTickReport> {
    if (this.inFlight) return { examined: 0, sent: 0, empty: 0, skipped: 0, failed: 0 }
    this.inFlight = true
    const report = { examined: 0, sent: 0, empty: 0, skipped: 0, failed: 0 }
    try {
      const rules = this.deps.store.listEnabled()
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
    const evidence = await this.evidenceFor(rule)
    const own = await readEnergyWindow(
      this.deps.history,
      rule.deviceId,
      deviceReportWindow(scheduleWindow.endMs, rule.windowHours),
      evidence,
    )
    const { report } = own
    if (!reportHasValue(report)) return this.nothingToSay(rule, scheduleWindow, report)

    const settled = await this.enqueue(
      rule,
      scheduleWindow,
      { ...evidence, after: own.proofs },
      report,
    )
    if (!settled.done) return 'failed'
    await this.deps.store.markGenerated(rule.id, scheduleWindow.endMs)
    return settled.gaveUp ? 'failed' : 'sent'
  }

  /** What the report may know beside the history. The live reading is an extra: it is never waited for. */
  private async evidenceFor(rule: NcDeviceReportRule): Promise<ReportEvidence> {
    const site = this.deps.site?.()
    const nowMs = this.now()
    return {
      nowMs,
      live: await this.readLive(rule),
      ...(site === undefined || site.zoneOnly === true ? {} : { isDark: darkAt(site) }),
    }
  }

  private async readLive(rule: NcDeviceReportRule): Promise<EnergySystemStatus | null> {
    const { liveReading, logger } = this.deps
    if (liveReading === undefined) return null
    try {
      const slice = await withinMs(liveReading(rule.deviceId), LIVE_WAIT_MS, 'the live reading')
      const live = slice === null ? null : EnergySystemStatusSchema.parse(slice)
      this.failedLive.delete(rule.deviceId)
      return live
    } catch (err) {
      if (this.failedLive.has(rule.deviceId)) return null
      this.failedLive.add(rule.deviceId)
      logger.warn('device-report: no live reading, hours with no row stay unknown', {
        tags: { deviceId: rule.deviceId },
        meta: { ruleId: rule.id, error: errMsg(err) },
      })
      return null
    }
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
    evidence: ReportEvidence,
    report: EnergyReport,
  ): Promise<EnqueueSettle> {
    const retryKey = enqueueRetryKey(rule, scheduleWindow.endMs)
    // A window whose enqueue failed keeps its built rows: the retry is the enqueue alone.
    const inputs =
      this.retry.held(retryKey) ?? (await this.build(rule, scheduleWindow, evidence, report))
    const result = await this.deps.outbox.enqueue(inputs)
    const settled = this.retry.settle(retryKey, inputs, result, this.deps.logger, rule.deviceId, {
      ruleId: rule.id,
      windowEndMs: scheduleWindow.endMs,
    })
    if (!settled.done || settled.gaveUp) return settled
    this.deps.logger.info('device-report delivered', {
      tags: { deviceId: rule.deviceId },
      meta: {
        ruleId: rule.id,
        targets: inputs.length,
        windowEndMs: scheduleWindow.endMs,
        failedReads: report.failedReads,
        chart: inputs.some((input) => input.payload.artifacts !== undefined),
      },
    })
    return settled
  }

  private async build(
    rule: NcDeviceReportRule,
    scheduleWindow: ClosedWindow,
    evidence: ReportEvidence,
    report: EnergyReport,
  ): Promise<readonly NcOutboxEnqueueInput[]> {
    const deviceName = this.deps.deviceName(rule.deviceId) ?? `#${String(rule.deviceId)}`
    this.logNullShares(rule, report)
    const timezone = this.deps.timeZone?.() ?? rule.schedule.timezone
    const previous = await this.previousFor(rule, evidence, report)
    const chart = rule.attachChart
      ? await this.chartFor(rule, scheduleWindow, report, deviceName, timezone)
      : null
    return buildDeviceReportOutboxInputs({
      texts: this.deps.texts,
      ruleId: rule.id,
      ruleName: rule.name,
      deviceId: rule.deviceId,
      deviceName,
      scheduleWindow,
      windowHours: rule.windowHours,
      report,
      previous,
      timezone,
      targets: rule.targets,
      priority: rule.priority,
      keepInFrontMin: keepInFrontMinOf(DEVICE_REPORT_KIND_ID, rule.delivery?.keepInFrontMin),
      ...(rule.targetOverrides !== undefined ? { targetOverrides: rule.targetOverrides } : {}),
      logger: this.deps.logger,
      ...(chart !== null ? { chart } : {}),
      ...(rule.template !== undefined ? { template: rule.template } : {}),
    })
  }

  /**
   * The equally long window that ended where this one begins, or null when the two cannot be
   * compared: a total over hours that were not recorded is smaller for that reason alone. It costs
   * the comparison and nothing else, and the reason is logged.
   */
  private async previousFor(
    rule: NcDeviceReportRule,
    evidence: ReportEvidence,
    report: EnergyReport,
  ): Promise<EnergyReport | null> {
    const without = (reason: string): null => {
      this.deps.logger.info('device-report: no comparison with the window before', {
        tags: { deviceId: rule.deviceId },
        meta: { ruleId: rule.id, reason },
      })
      return null
    }
    if (report.uncovered !== null) return without(`this window: ${report.uncovered}`)
    const { fromMs, toMs, resolution } = report.window
    try {
      const previous = await readEnergyReport(
        this.deps.history,
        rule.deviceId,
        { fromMs: fromMs - (toMs - fromMs), toMs: fromMs, resolution },
        evidence,
      )
      if (previous.uncovered !== null) return without(`the window before: ${previous.uncovered}`)
      return previous
    } catch (err) {
      return without(`the window before could not be read: ${errMsg(err)}`)
    }
  }

  /** Every share that came out null says why: "n/d" in the text must have a cause on record. */
  private logNullShares(rule: NcDeviceReportRule, report: EnergyReport): void {
    const reasons = Object.entries(report.shares).flatMap(([name, share]) =>
      share.value === null && share.reason !== 'absent' ? [`${name}:${share.reason}`] : [],
    )
    if (reasons.length === 0) return
    this.deps.logger.info('device-report: shares not computed', {
      tags: { deviceId: rule.deviceId },
      meta: { ruleId: rule.id, reasons },
    })
  }

  /**
   * The infographic, or null. A picture that cannot be made or published costs the
   * picture and nothing else (D391): the failure is logged with the device and the
   * text is delivered without it.
   */
  private async chartFor(
    rule: NcDeviceReportRule,
    scheduleWindow: ClosedWindow,
    report: EnergyReport,
    deviceName: string,
    timezone: string | undefined,
  ): Promise<DeviceReportChartRef | null> {
    const publish = this.deps.chartPublisher?.()
    const tags = { deviceId: rule.deviceId }
    if (publish === undefined) {
      this.deps.logger.info('device-report: chart not attached, no artifact plane on this node', {
        tags,
        meta: { ruleId: rule.id },
      })
      return null
    }
    try {
      const render = this.deps.renderChart ?? renderEnergyChartPng
      const png = await render(
        buildEnergyChartInput(report, {
          texts: this.deps.texts,
          deviceName,
          windowHours: rule.windowHours,
          timezone,
        }),
      )
      const { artifactId } = await publish(png, CHART_MIME, {
        // Deliberately filed as a poster kind: the artefact library has no report kind
        // of its own and a new kind would be a new viewer filter. A poster kind is
        // hidden from the default artefact gallery; the chart is reached from the
        // notification that carries it.
        kind: 'event-still',
        deviceId: rule.deviceId,
        deviceIds: [rule.deviceId],
        capturedAt: scheduleWindow.endMs,
        ruleId: rule.id,
        ruleName: rule.name,
        ...(rule.ownerUserId !== undefined ? { ownerUserId: rule.ownerUserId } : {}),
        targetIds: rule.targets.map((t) => t.targetId),
      })
      if (artifactId === null) {
        this.deps.logger.warn('device-report: chart not attached, the hub store did not take it', {
          tags,
          meta: { ruleId: rule.id },
        })
        return null
      }
      return { artifactId, mime: CHART_MIME, name: CHART_NAME }
    } catch (err) {
      this.deps.logger.warn('device-report: chart failed, delivering the text only', {
        tags,
        meta: { ruleId: rule.id, error: err instanceof Error ? err.message : String(err) },
      })
      return null
    }
  }
}
