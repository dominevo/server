/**
 * What an energy summary says in words (planning#1138, #1629): the sentence of the closed
 * notification, and the whole text for whoever draws nothing.
 *
 * Plain facts in, words out: no rule, no store, no target. Words come from {@link NcTextCatalog},
 * numbers use that language's separators. A part the device does not have is left out; a value that
 * could not be read is "n/d" (D393), never a 0; without a value before there is no comparison.
 */

import type { NcTextCatalog } from '../text-catalog.js'
import { ncSentenceCaseBody } from '../text-compose.js'
import { directionalPeaks, type PeakFigure, shareText } from './device-report-figures.js'
import type { EnergyReport, ReportLine } from './device-report-read.js'
import type { Share } from './device-report-shares.js'

const FRACTION_DIGITS = 1
const ROUNDING = 10 ** FRACTION_DIGITS

export interface EnergyFacts {
  readonly report: EnergyReport
  /** The equally long window that ended where this one begins. Null = nothing to compare with. */
  readonly previous: EnergyReport | null
  readonly windowHours: number
  /** The zone the hours are told in. Absent = the host's. */
  readonly timezone?: string | undefined
}

/** The catalog texts of {@link energyText}: one the operator worded may say more than is drawn. */
export const ENERGY_TEXT_KEYS = [
  'device-report.energy.line.window',
  'device-report.energy.line.produced',
  'device-report.energy.line.exported',
  'device-report.energy.line.imported',
  'device-report.energy.line.house',
  'device-report.energy.line.heatPump',
  'device-report.energy.line.battery',
  'device-report.energy.line.state',
  'device-report.energy.line.withPrevious',
  'device-report.energy.state.soc',
  'device-report.energy.state.withStored',
  'device-report.energy.state.withCapacity',
  'device-report.energy.say.produced',
  'device-report.energy.say.productionUnread',
  'device-report.energy.say.house',
  'device-report.energy.say.imported',
  'device-report.energy.say.exported',
  'device-report.energy.say.heatPump',
  'device-report.energy.say.more',
  'device-report.energy.say.less',
  'device-report.energy.say.same',
  'device-report.energy.say.selfSufficiency',
] as const

export function numberText(texts: NcTextCatalog, value: number): string {
  return new Intl.NumberFormat(texts.language, {
    maximumFractionDigits: FRACTION_DIGITS,
  }).format(value)
}

/** A value with its unit, "n/d" for an unreadable one, "" for an absent one. */
export type ReportUnit = 'kWh' | '%'

export function lineText(
  texts: NcTextCatalog,
  line: ReportLine,
  unit: ReportUnit,
  absent = '',
): string {
  if (line.kind === 'absent') return absent
  if (line.kind === 'unknown') return texts.text({ key: 'device-report.na' })
  const n = numberText(texts, line.value)
  return unit === '%' ? `${n} %` : `${n} kWh`
}

/** The totals that can lead the sentence, in that order: the first that was read does. */
const LEADS = [
  { field: 'producedKwh', name: 'produced' },
  { field: 'houseKwh', name: 'house' },
  { field: 'importedKwh', name: 'imported' },
  { field: 'exportedKwh', name: 'exported' },
  { field: 'heatPumpKwh', name: 'heatPump' },
] as const
type LeadName = (typeof LEADS)[number]['name']

function leadOf(
  report: EnergyReport,
): { readonly lead: (typeof LEADS)[number]; readonly value: number } | undefined {
  for (const lead of LEADS) {
    const line = report[lead.field]
    if (line.kind === 'value') return { lead, value: line.value }
  }
  return undefined
}

/** "2 kWh more than in the 24 h before": the difference of the two numbers as they are written. */
function comparedText(
  texts: NcTextCatalog,
  now: number,
  before: ReportLine | undefined,
  windowHours: number,
): string[] {
  if (before?.kind !== 'value') return []
  const tenths = Math.round(now * ROUNDING) - Math.round(before.value * ROUNDING)
  const direction = tenths === 0 ? 'same' : tenths > 0 ? 'more' : 'less'
  return [
    texts.text({
      key: `device-report.energy.say.${direction}`,
      vars: {
        value: `${numberText(texts, Math.abs(tenths) / ROUNDING)} kWh`,
        windowHours: String(windowHours),
      },
    }),
  ]
}

/** The operator worded the line of this total and not the sentence: his words say it, alone. */
const isInHisWords = (texts: NcTextCatalog, name: LeadName): boolean =>
  texts.isEdited(`device-report.energy.line.${name}`) &&
  !texts.isEdited(`device-report.energy.say.${name}`)

/** The result in one sentence, or "" when no total was read. */
export function energySentence(texts: NcTextCatalog, facts: EnergyFacts): string {
  const { report, previous, windowHours } = facts
  const found = leadOf(report)
  if (found === undefined) return ''
  const { lead, value } = found
  const { selfSufficiencyPct } = report.shares
  const say = (key: string, own: string): string =>
    texts.text({ key: `device-report.energy.say.${key}`, vars: { value: own } })
  const clauses = [
    ...(report.producedKwh.kind === 'unknown' && !isInHisWords(texts, 'produced')
      ? [say('productionUnread', texts.text({ key: 'device-report.na' }))]
      : []),
    ...(isInHisWords(texts, lead.name)
      ? []
      : [
          say(lead.name, lineText(texts, { kind: 'value', value }, 'kWh')),
          ...comparedText(texts, value, previous?.[lead.field], windowHours),
        ]),
    ...(selfSufficiencyPct.value === null
      ? []
      : [say('selfSufficiency', shareText(texts, selfSufficiencyPct))]),
  ]
  const [first = '', ...rest] = clauses
  // Only the sentence is capitalised: "The house used" is a clause of its own after another one.
  const inside = rest.map((clause) => clause.charAt(0).toLocaleLowerCase() + clause.slice(1))
  return ncSentenceCaseBody([first, ...inside].join(', '))
}

/** Where a part of the house's energy came from. */
export interface HouseSource {
  readonly name: 'solar' | 'battery' | 'grid'
  readonly label: string
  /** "9 kWh"; absent when it could not be worked out. */
  readonly energy?: string
  /** "56,3 %"; absent when the shares do not add up to the house. */
  readonly share?: string
}

/**
 * The sources of the house, only those the system has. None when they contradict each other, as
 * when the grid filled the battery: what came in was not all for the house.
 */
export function houseSources(texts: NcTextCatalog, report: EnergyReport): readonly HouseSource[] {
  const { houseKwh, producedKwh, importedKwh, dischargedKwh, shares } = report
  if (houseKwh.kind !== 'value') return []
  if (shares.houseFromGridPct.reason === 'inconsistent-inputs') return []
  const house = houseKwh.value
  const label = (name: string): string => texts.text({ key: `device-report.chart.source.${name}` })
  const solar = shares.houseFromSolarPct.value
  const solarLine: ReportLine =
    solar === null ? { kind: 'unknown' } : { kind: 'value', value: (solar * house) / 100 }
  const parts: readonly {
    readonly name: HouseSource['name']
    readonly line: ReportLine
    readonly share: Share
  }[] = [
    ...(producedKwh.kind === 'absent'
      ? []
      : [{ name: 'solar' as const, line: solarLine, share: shares.houseFromSolarPct }]),
    ...(dischargedKwh.kind === 'absent'
      ? []
      : [{ name: 'battery' as const, line: dischargedKwh, share: shares.houseFromBatteryPct }]),
    ...(importedKwh.kind === 'absent'
      ? []
      : [{ name: 'grid' as const, line: importedKwh, share: shares.houseFromGridPct }]),
  ]
  const isAll = parts.every(({ share }) => share.value !== null)
  if (!parts.some(({ line }) => line.kind === 'value')) return []
  return parts.map(({ name, line, share }) => ({
    name,
    label: label(name),
    // With a share missing nobody knows how much of it the house took, but never more than it used.
    ...(line.kind === 'value' && (isAll || line.value <= house)
      ? { energy: lineText(texts, line, 'kWh') }
      : {}),
    ...(isAll ? { share: shareText(texts, share) } : {}),
  }))
}

/** "25 % of the house", or "" without a share. */
export function heatPumpShareText(texts: NcTextCatalog, { shares }: EnergyReport): string {
  return shares.heatPumpOfHousePct.value === null
    ? ''
    : texts.text({
        key: 'device-report.heatPump.share',
        vars: { value: shareText(texts, shares.heatPumpOfHousePct) },
      })
}

export interface PeakText {
  readonly name: 'solar' | 'house'
  readonly label: string
  /** "4,2 kW at 13:05", or "n/d". */
  readonly value: string
}

/** The peaks of the sun and of the house, those the system meters. */
export function peakTexts(texts: NcTextCatalog, facts: EnergyFacts): readonly PeakText[] {
  const peaks = directionalPeaks(texts, facts.report.peaks, facts.windowHours, facts.timezone)
  const hasPump = facts.report.heatPumpKwh.kind !== 'absent' || peaks.heatPump.text !== ''
  const valueOf = ({ text, at }: PeakFigure): string =>
    at === ''
      ? text
      : texts.text({ key: 'device-report.chart.peak.at', vars: { value: text, time: at } })
  return (['solar', 'house'] as const)
    .filter((name) => peaks[name].text !== '')
    .map((name) => ({
      name,
      // The meter of the house leaves the heat pump out, and no reading says when both peaked.
      label: texts.text({
        key: `device-report.peak.${name === 'house' && hasPump ? 'houseWithoutPump' : name}`,
      }),
      value: valueOf(peaks[name]),
    }))
}

/** The state-of-charge detail: "72 % (7,2 of 10 kWh)" with whatever is known. */
function stateDetail(texts: NcTextCatalog, report: EnergyReport): string {
  const soc = lineText(texts, report.socPct, '%', texts.text({ key: 'device-report.na' }))
  const stored = report.storedKwh
  const capacity = report.capacityKwh
  if (stored.kind === 'value' && capacity.kind === 'value') {
    return texts.text({
      key: 'device-report.energy.state.withCapacity',
      vars: {
        soc,
        stored: numberText(texts, stored.value),
        capacity: lineText(texts, capacity, 'kWh'),
      },
    })
  }
  if (stored.kind === 'value') {
    return texts.text({
      key: 'device-report.energy.state.withStored',
      vars: { soc, stored: lineText(texts, stored, 'kWh') },
    })
  }
  return texts.text({ key: 'device-report.energy.state.soc', vars: { soc } })
}

/** The totals, each with the one before; those the sentence said are not said again. */
function totalLines(
  texts: NcTextCatalog,
  { report, previous }: EnergyFacts,
  said: ReadonlySet<LeadName>,
): string[] {
  const totals = [
    { name: 'produced', field: 'producedKwh' },
    { name: 'exported', field: 'exportedKwh' },
    { name: 'imported', field: 'importedKwh' },
    { name: 'house', field: 'houseKwh' },
  ] as const
  return totals.flatMap(({ name, field }) => {
    const line = report[field]
    if (line.kind === 'absent' || said.has(name)) return []
    const before = previous?.[field]
    const own = lineText(texts, line, 'kWh')
    const value =
      line.kind === 'value' && before?.kind === 'value'
        ? texts.text({
            key: 'device-report.energy.line.withPrevious',
            vars: { value: own, previous: lineText(texts, before, 'kWh') },
          })
        : own
    return [texts.text({ key: `device-report.energy.line.${name}`, vars: { value } })]
  })
}

/** Everything the drawing says, line by line: the sentence, then one line per part of the system. */
export function energyText(texts: NcTextCatalog, facts: EnergyFacts): string {
  const { report, windowHours } = facts
  const na = texts.text({ key: 'device-report.na' })
  const sentence = energySentence(texts, facts)
  const lead = leadOf(report)?.lead.name
  const led: readonly LeadName[] = [
    ...(lead === undefined ? [] : [lead]),
    ...(lead !== undefined && report.producedKwh.kind === 'unknown' ? ['produced' as const] : []),
  ]
  const said = new Set(led.filter((name) => !texts.isEdited(`device-report.energy.line.${name}`)))
  const sources = houseSources(texts, report)
  const share = heatPumpShareText(texts, report)
  const lines = [
    sentence,
    texts.text({
      key: 'device-report.energy.line.window',
      vars: { windowHours: String(windowHours) },
    }),
    ...totalLines(texts, facts, said),
    ...(sources.length === 0
      ? []
      : [
          `${texts.text({ key: 'device-report.chart.heading.sources' })}: ${sources
            .map((source) => `${source.label} ${source.share ?? source.energy ?? na}`)
            .join(', ')}`,
        ]),
    ...(report.heatPumpKwh.kind === 'absent' || (said.has('heatPump') && share === '')
      ? []
      : [
          texts.text({
            key: 'device-report.energy.line.heatPump',
            vars: {
              value: `${lineText(texts, report.heatPumpKwh, 'kWh')}${share === '' ? '' : ` (${share})`}`,
            },
          }),
        ]),
    ...(report.chargedKwh.kind === 'absent' && report.dischargedKwh.kind === 'absent'
      ? []
      : [
          texts.text({
            key: 'device-report.energy.line.battery',
            vars: {
              charged: lineText(texts, report.chargedKwh, 'kWh', na),
              discharged: lineText(texts, report.dischargedKwh, 'kWh', na),
            },
          }),
        ]),
    ...([report.socPct, report.storedKwh, report.capacityKwh].every((l) => l.kind === 'absent')
      ? []
      : [
          texts.text({
            key: 'device-report.energy.line.state',
            vars: { detail: stateDetail(texts, report) },
          }),
        ]),
    ...peakTexts(texts, facts).map(({ label, value }) => `${label}: ${value}`),
  ]
  return lines.filter((line) => line !== '').join('\n')
}
