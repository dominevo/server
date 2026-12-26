/**
 * What the opened notification of an energy summary draws (planning#1629): four figures with the
 * value of the window before, the power of the sun and the house over the window, where the energy
 * of the house came from, then battery, heat pump and the two peaks.
 *
 * Plain facts in, blocks out: it knows no rule, no store and no target, so it can move with the
 * report to another provider. The apps draw no line chart, so the curve is a row per part of the
 * window. A part the system does not have is left out; a value that could not be read is "n/d".
 */
import type {
  NotificationBlock,
  NotificationFigure,
  NotificationListRow,
  NotificationListSection,
  NotificationStep,
} from '@dominevo/types'
import { dayText, hourText } from '../hour-text.js'
import type { NcTextCatalog } from '../text-catalog.js'
import { ncSentenceCaseBody } from '../text-compose.js'
import {
  type EnergyFacts,
  heatPumpShareText,
  type HouseSource,
  houseSources,
  lineText,
  numberText,
  peakTexts,
} from './device-report-body.js'
import { CHART_TONES } from './device-report-chart-svg.js'
import type { CurvePart } from './device-report-curve.js'
import { powerText, reportTimeText } from './device-report-figures.js'
import type { ReportLine } from './device-report-read.js'

const FIGURES = 4
const SEPARATOR = ' \u00B7 '

/** The template variables the words beside the drawing hold: what they say is not drawn. */
export type EnergySaid = ReadonlySet<string>
const NOTHING_SAID: EnergySaid = new Set()
/** The variable that stands for the whole text. */
const SUMMARY = 'summary'

const SOURCE_COLOR: Readonly<Record<HouseSource['name'], string>> = {
  solar: CHART_TONES.solar,
  battery: CHART_TONES.battery,
  grid: CHART_TONES.grid,
}

const labelOf = (texts: NcTextCatalog, key: string): string =>
  texts.text({ key: `device-report.${key}` })

interface FigureSpec {
  readonly name: string
  readonly now: ReportLine
  readonly before: ReportLine | undefined
  readonly unit: 'kWh' | '%'
}

/** The four figures that say most of the system, in this order. */
function figureSpecs({ report, previous }: EnergyFacts, says: (name: string) => boolean) {
  const share = (own: EnergyFacts['report'] | null): ReportLine => {
    if (own === null || own.houseKwh.kind === 'absent') return { kind: 'absent' }
    const { value, reason } = own.shares.selfSufficiencyPct
    if (reason === 'absent') return { kind: 'absent' }
    return value === null ? { kind: 'unknown' } : { kind: 'value', value }
  }
  const specs: readonly FigureSpec[] = [
    { name: 'produced', now: report.producedKwh, before: previous?.producedKwh, unit: 'kWh' },
    { name: 'house', now: report.houseKwh, before: previous?.houseKwh, unit: 'kWh' },
    { name: 'exported', now: report.exportedKwh, before: previous?.exportedKwh, unit: 'kWh' },
    { name: 'selfSufficiency', now: share(report), before: share(previous), unit: '%' },
    { name: 'imported', now: report.importedKwh, before: previous?.importedKwh, unit: 'kWh' },
  ]
  return specs.filter(({ name, now }) => now.kind !== 'absent' && !says(name)).slice(0, FIGURES)
}

/**
 * The unit of an energy is in the label: four tiles share the width of a phone, and "12,3 kWh" is
 * cut in one of them at a large text size.
 */
function figureOf(
  texts: NcTextCatalog,
  { name, now, before, unit }: FigureSpec,
): NotificationFigure {
  return {
    value:
      unit === 'kWh' && now.kind === 'value'
        ? numberText(texts, now.value)
        : lineText(texts, now, unit),
    label: labelOf(texts, `figures.${name}`),
    ...(now.kind === 'value' && before?.kind === 'value'
      ? {
          detail: texts.text({
            key: 'device-report.figures.previous',
            vars: { value: lineText(texts, before, unit) },
          }),
        }
      : {}),
  }
}

function curveBlock(texts: NcTextCatalog, facts: EnergyFacts): NotificationBlock[] {
  const { curve, curveOmitsHeatPump } = facts.report
  const lines = curve.flatMap(({ solarW, houseW }) => [solarW, houseW])
  if (!lines.some(({ kind }) => kind === 'value')) return []
  const watts = (name: 'solar' | 'house', line: ReportLine): string[] => {
    if (line.kind === 'absent') return []
    const value =
      line.kind === 'unknown'
        ? labelOf(texts, 'na')
        : // An inverter at rest draws a few watts: that is no production, not a negative one.
          powerText(texts, name === 'solar' ? Math.max(0, line.value) : line.value)
    return [texts.text({ key: `device-report.curve.at.${name}`, vars: { value } })]
  }
  const stepOf = ({ fromMs, solarW, houseW }: CurvePart): NotificationStep => {
    const [text = '', value] = [...watts('solar', solarW), ...watts('house', houseW)]
    return {
      time: reportTimeText(texts, fromMs, facts.windowHours, facts.timezone),
      text,
      ...(value === undefined ? {} : { value }),
    }
  }
  const [first] = curve
  const which =
    first?.solarW.kind === 'absent' ? 'house' : first?.houseW.kind === 'absent' ? 'solar' : 'both'
  const title = `curve.title.${which}${curveOmitsHeatPump && which !== 'solar' ? 'WithoutPump' : ''}`
  return [{ kind: 'steps', title: labelOf(texts, title), steps: curve.map(stepOf) }]
}

function batteryRow(
  texts: NcTextCatalog,
  { report }: EnergyFacts,
  says: (name: string) => boolean,
): NotificationListRow[] {
  const { socPct, chargedKwh, dischargedKwh, storedKwh, capacityKwh } = report
  const moved = (name: 'charged' | 'discharged', line: ReportLine): string[] =>
    line.kind === 'absent' || says(name)
      ? []
      : [
          texts.text({
            key: `device-report.battery.${name}`,
            vars: { value: lineText(texts, line, 'kWh') },
          }),
        ]
  const held =
    storedKwh.kind !== 'value' || says('stored')
      ? []
      : [
          capacityKwh.kind === 'value'
            ? texts.text({
                key: 'device-report.battery.heldOf',
                vars: {
                  stored: numberText(texts, storedKwh.value),
                  capacity: lineText(texts, capacityKwh, 'kWh'),
                },
              })
            : texts.text({
                key: 'device-report.battery.held',
                vars: { stored: lineText(texts, storedKwh, 'kWh') },
              }),
        ]
  const details = [
    ...moved('charged', chargedKwh),
    ...moved('discharged', dischargedKwh),
    ...held,
  ].join(', ')
  const charge = says('soc') ? '' : lineText(texts, socPct, '%')
  if (charge === '' && details === '') return []
  return [
    {
      title: labelOf(texts, 'chart.source.battery'),
      ...(charge === '' ? {} : { value: charge }),
      ...(details === '' ? {} : { detail: ncSentenceCaseBody(details) }),
    },
  ]
}

function heatPumpRow(
  texts: NcTextCatalog,
  { report }: EnergyFacts,
  says: (name: string) => boolean,
): NotificationListRow[] {
  if (report.heatPumpKwh.kind === 'absent' || says('heatPump')) return []
  const share = says('heatPumpOfHouse') ? '' : heatPumpShareText(texts, report)
  return [
    {
      title: labelOf(texts, 'chart.energy.heatPump'),
      value: lineText(texts, report.heatPumpKwh, 'kWh'),
      ...(share === '' ? {} : { detail: share }),
    },
  ]
}

/** The rows under the figures; `figured`: the totals that are a figure already. */
function listBlock(
  texts: NcTextCatalog,
  facts: EnergyFacts,
  says: (name: string) => boolean,
  figured: ReadonlySet<string>,
): NotificationBlock[] {
  const { report } = facts
  const na = labelOf(texts, 'na')
  const sources = ['houseFromSolar', 'houseFromBattery', 'houseFromGrid'].some(says)
    ? []
    : houseSources(texts, report)
  const isImportDrawn = figured.has('imported') || sources.some(({ name }) => name === 'grid')
  const details: NotificationListRow[] = [
    ...(isImportDrawn || report.importedKwh.kind === 'absent' || says('imported')
      ? []
      : [
          {
            title: labelOf(texts, 'chart.energy.imported'),
            value: lineText(texts, report.importedKwh, 'kWh'),
          },
        ]),
    ...batteryRow(texts, facts, says),
    ...heatPumpRow(texts, facts, says),
    ...peakTexts(texts, facts)
      .filter(({ name }) => !says(name === 'solar' ? 'peakSolar' : 'peakHouse'))
      .filter(({ name }) => !says(`${name}Max`))
      .map(({ label, value }) => ({ title: label, value })),
  ]
  const sections: NotificationListSection[] = [
    ...(sources.length === 0
      ? []
      : [
          {
            title: labelOf(texts, 'chart.heading.sources'),
            rows: sources.map(({ name, label, energy, share }) => ({
              title: label,
              value: [energy, share].filter((part) => part !== undefined).join(SEPARATOR) || na,
              color: SOURCE_COLOR[name],
            })),
          },
        ]),
    ...(details.length === 0 ? [] : [{ title: labelOf(texts, 'details'), rows: details }]),
  ]
  return sections.length === 0 ? [] : [{ kind: 'list', sections }]
}

/** What the opened notification draws, or `undefined` when the words beside it say it all. */
export function energyBlocks(
  texts: NcTextCatalog,
  facts: EnergyFacts,
  said: EnergySaid = NOTHING_SAID,
): NotificationBlock[] | undefined {
  const says = (name: string): boolean => said.has(name) || said.has(SUMMARY)
  const specs = figureSpecs(facts, says)
  const { fromMs } = facts.report.window
  const blocks: NotificationBlock[] = [
    ...(specs.length === 0
      ? []
      : [
          {
            kind: 'figures' as const,
            title: texts.text({
              key: 'device-report.figures.title',
              vars: {
                windowHours: String(facts.windowHours),
                from: `${dayText(texts.language, fromMs, facts.timezone)} ${hourText(fromMs, facts.timezone)}`,
              },
            }),
            figures: specs.map((spec) => figureOf(texts, spec)),
          },
        ]),
    ...curveBlock(texts, facts),
    ...listBlock(texts, facts, says, new Set(specs.map(({ name }) => name))),
  ]
  return blocks.length === 0 ? undefined : blocks
}
