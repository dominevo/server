/**
 * A device report → ordinary outbox rows.
 *
 * Unlike the calendar digest, a report is ABOUT one device, so its rows are filed
 * under that device's real id (history, per-device removal, per-device mutes all
 * find it). Text is frozen at enqueue, in the hub language.
 */

import {
  type IScopedLogger,
  keepInFrontField,
  type NcRuleTarget,
  type NcTargetOverrides,
  notificationTextClosed,
} from '@dominevo/types'
import { closedMoreWords, drawnContent, type NcRowDrawing, rowDrawing } from '../drawn-content.js'
import { hourText, isoDayText } from '../hour-text.js'
import type { NcOutboxEnqueueInput, NcOutboxPayload } from '../outbox.js'
import { renderTemplate, templatePlaceholders } from '../render-template.js'
import { targetDelivery, targetsInSchedule } from '../target-settings.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { ClosedWindow } from '../timelapse/window-bounds.js'
import {
  ENERGY_TEXT_KEYS,
  type EnergyFacts,
  energySentence,
  energyText,
  lineText,
} from './device-report-body.js'
import { energyBlocks } from './device-report-content.js'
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
  /** The window before, when it can be compared with. */
  readonly previous?: EnergyReport | null
  /** The zone the hours are told in. Absent = the host's. */
  readonly timezone?: string | undefined
  readonly targets: readonly NcRuleTarget[]
  readonly disabledTargetIds?: readonly string[]
  readonly priority: number
  /** Keep it in front on a phone for so long (planning#1636); absent or 0 = no. */
  readonly keepInFrontMin?: number
  readonly template?: NcDeviceReportTemplate
  /** Per-target settings (D1032). */
  readonly targetOverrides?: NcTargetOverrides
  /** Names a target skipped by its own schedule, and a drawing that was refused. */
  readonly logger: IScopedLogger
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

/** `YYYY-MM-DD HH:MM` in the zone of the report. */
function clockOf(atMs: number, timezone: string | undefined): string {
  return `${isoDayText(atMs, timezone)} ${hourText(atMs, timezone)}`
}

function factsOf(input: DeviceReportDeliveryInput): EnergyFacts {
  const { report, previous = null, windowHours, timezone } = input
  return { report, previous, windowHours, timezone }
}

/** A body that is the summary and nothing else is ours. */
const SUMMARY_ALONE = /^\s*\{\{\s*summary\s*\}\}\s*$/

/**
 * The drawing beside a body. Ours holds what the drawing holds: closed, the row says the sentence
 * alone. Words of the author stay, and what they already say is not drawn again.
 */
function drawingFor(
  input: DeviceReportDeliveryInput,
  body: string,
  template: string | undefined,
): NcRowDrawing {
  const { texts } = input
  const facts = factsOf(input)
  const isOurs = template === undefined || template.trim() === '' || SUMMARY_ALONE.test(template)
  const drawn = drawnContent({
    logger: input.logger,
    texts,
    deviceId: input.deviceId,
    meta: { ruleId: input.ruleId, delivery: 'device-report' },
    blocks: () => energyBlocks(texts, facts, new Set(isOurs ? [] : templatePlaceholders(template))),
  })
  if (drawn === undefined) return {}
  if (!isOurs || ENERGY_TEXT_KEYS.some((key) => texts.isEdited(key)) || drawn.closed === undefined)
    return rowDrawing({ content: drawn.content, besideBody: true })
  const sentence = energySentence(texts, facts)
  return rowDrawing({
    content: drawn.content,
    closed: notificationTextClosed(sentence === '' ? body : sentence, closedMoreWords(texts)),
  })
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
    from: clockOf(report.window.fromMs, input.timezone),
    to: clockOf(report.window.toMs, input.timezone),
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
    ...peakVars(texts, report.peaks, input.windowHours, input.timezone),
    ...directionalPeakVars(texts, report.peaks, input.windowHours, input.timezone),
    ...shareVars(texts, report),
    summary: energyText(texts, factsOf(input)),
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
    body: renderTemplate(template?.body, vars) ?? energyText(input.texts, factsOf(input)),
  })
  const rule = {
    id: input.ruleId,
    name: input.ruleName,
    priority: input.priority,
    targetOverrides: input.targetOverrides,
  }
  const recordId = deviceReportRecordId(input.ruleId, input.scheduleWindow.endMs)

  const enabled = input.targets.filter((t) => !optedOut.has(t.targetId))
  const scheduled = targetsInSchedule(
    input.logger,
    rule,
    enabled,
    input.scheduleWindow.endMs,
    input.deviceId,
  )
  return scheduled.map((target) => {
    const own = targetDelivery(rule, target)
    const template = own.texts === undefined ? input.template : { ...input.template, ...own.texts }
    const { title, body } = textsFor(template)
    const params = stringParams(own.params)
    const payload: NcOutboxPayload = {
      ruleName: input.ruleName,
      delivery: 'device-report',
      priority: own.priority,
      ...keepInFrontField(input.keepInFrontMin),
      ...(own.settings !== undefined ? { targetSettings: own.settings } : {}),
      template: { title, body },
      ...drawingFor(input, body, template?.body),
      media: 'none',
      ...(input.chart !== undefined
        ? { artifacts: [{ mediaType: 'image' as const, ...input.chart, undrawn: true as const }] }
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
