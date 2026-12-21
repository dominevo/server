/**
 * A device report → ordinary outbox rows.
 *
 * Unlike the calendar digest, a report is ABOUT one device, so its rows are filed
 * under that device's real id (history, per-device removal, per-device mutes all
 * find it). Text is frozen at enqueue, in the hub language.
 */

import type { IScopedLogger, NcRuleTarget, NcTargetOverrides } from '@dominevo/types'
import type { NcOutboxEnqueueInput, NcOutboxPayload } from '../outbox.js'
import { renderTemplate } from '../render-template.js'
import { targetDelivery, targetsInSchedule } from '../target-settings.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { ClosedWindow } from '../timelapse/window-bounds.js'
import { formatEnergyReportBody, lineText } from './device-report-body.js'
import { directionalPeakVars, peakVars, shareVars } from './device-report-figures.js'
import type { EnergyReport } from './device-report-read.js'
import type { NcDeviceReportTemplate } from './device-report-rule.js'

export interface DeviceReportDeliveryInput {
  readonly texts: NcTextCatalog
  readonly ruleId: string
  readonly ruleName: string
  readonly deviceId: number
  readonly deviceName: string
  readonly scheduleWindow: ClosedWindow
  readonly windowHours: number
  readonly report: EnergyReport
  readonly targets: readonly NcRuleTarget[]
  readonly disabledTargetIds?: readonly string[]
  readonly priority: number
  readonly template?: NcDeviceReportTemplate
  /** Per-target settings (D1032); `logger` names a target skipped by its own schedule. */
  readonly targetOverrides?: NcTargetOverrides
  readonly logger?: IScopedLogger
  /** The already-public link to the infographic PNG; absent = text only. */
  readonly chart?: DeviceReportChartRef
}

/** The chart, named by its id in the hub `artifacts` store (the outbox row is durable JSON). */
export interface DeviceReportChartRef {
  readonly artifactId: string
  readonly mime: string
  readonly name: string
}

function deviceReportRecordId(ruleId: string, windowEndMs: number): string {
  return `device-report:${ruleId}:${windowEndMs}`
}

/** `YYYY-MM-DD HH:MM` in the host timezone. */
function clockOf(atMs: number): string {
  const d = new Date(atMs)
  const date = `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${date} ${time}`
}

function derivedBody(input: DeviceReportDeliveryInput): string {
  return formatEnergyReportBody(input.texts, input.report, input.windowHours)
}

/** Every variable a template may use; an absent series reads "n/d", never a blank. */
function templateVars(input: DeviceReportDeliveryInput): Record<string, string> {
  const { texts, report } = input
  const na = texts.text({ key: 'device-report.na' })
  const kwh = (line: EnergyReport['producedKwh']): string => lineText(texts, line, 'kWh', na)
  const capacity = report.capacityKwh
  return {
    rule: input.ruleName,
    device: input.deviceName,
    from: clockOf(report.window.fromMs),
    to: clockOf(report.window.toMs),
    windowHours: String(input.windowHours),
    produced: kwh(report.producedKwh),
    exported: kwh(report.exportedKwh),
    imported: kwh(report.importedKwh),
    house: kwh(report.houseKwh),
    heatPump: kwh(report.heatPumpKwh),
    charged: kwh(report.chargedKwh),
    discharged: kwh(report.dischargedKwh),
    soc: lineText(texts, report.socPct, '%', na),
    stored: kwh(report.storedKwh),
    capacity: kwh(capacity),
    selfConsumption: lineText(texts, report.selfConsumptionPct, '%', na),
    ...peakVars(texts, report.peaks, input.windowHours),
    ...directionalPeakVars(texts, report.peaks, input.windowHours),
    ...shareVars(texts, report),
    summary: derivedBody(input),
  }
}

function stringParams(
  params: Readonly<Record<string, unknown>> | undefined,
): Record<string, string> | undefined {
  if (params === undefined) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'string') out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** One outbox row per enabled target. Ready for `NcOutbox.enqueue`. */
export function buildDeviceReportOutboxInputs(
  input: DeviceReportDeliveryInput,
): readonly NcOutboxEnqueueInput[] {
  const vars = templateVars(input)
  const optedOut = new Set(input.disabledTargetIds ?? [])
  // A target's own texts replace the rule's for that target only (D1032).
  const textsFor = (
    template: NcDeviceReportTemplate | undefined,
  ): { title: string; body: string } => ({
    title: input.texts.text({ key: 'device-report.energy.title', template: template?.title, vars }),
    body: renderTemplate(template?.body, vars) ?? derivedBody(input),
  })
  const rule = {
    id: input.ruleId,
    name: input.ruleName,
    priority: input.priority,
    targetOverrides: input.targetOverrides,
  }
  const recordId = deviceReportRecordId(input.ruleId, input.scheduleWindow.endMs)

  const enabled = input.targets.filter((t) => !optedOut.has(t.targetId))
  const scheduled =
    input.logger === undefined
      ? enabled
      : targetsInSchedule(input.logger, rule, enabled, input.scheduleWindow.endMs, input.deviceId)
  return scheduled.map((target) => {
    const own = targetDelivery(rule, target)
    const { title, body } = textsFor(
      own.texts === undefined ? input.template : { ...input.template, ...own.texts },
    )
    const params = stringParams(own.params)
    const payload: NcOutboxPayload = {
      ruleName: input.ruleName,
      delivery: 'device-report',
      priority: own.priority,
      ...(own.settings !== undefined ? { targetSettings: own.settings } : {}),
      template: { title, body },
      media: 'none',
      ...(input.chart !== undefined
        ? { artifacts: [{ mediaType: 'image' as const, ...input.chart }] }
        : {}),
      ...(params !== undefined ? { params } : {}),
      subject: {
        deviceId: input.deviceId,
        className: 'device-report',
        zones: [],
        timestamp: input.scheduleWindow.endMs,
      },
    }
    return {
      ruleId: input.ruleId,
      targetId: target.targetId,
      deviceId: input.deviceId,
      recordKind: 'device-report' as const,
      recordId,
      payload,
    }
  })
}
