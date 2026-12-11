/**
 * Plain-text body and template variables of an energy summary.
 *
 * Words come from {@link NcTextCatalog} — the SAME language the rest of the
 * notification centre speaks. Numbers use that language's separators. A line the
 * device has no series for is left out; a value it has but could not be read is
 * "n/d" (D393), never a 0.
 */

import type { NcTextCatalog } from '../text-catalog.js'
import type { EnergyReport, ReportLine } from './device-report-read.js'

const FRACTION_DIGITS = 1

function numberText(texts: NcTextCatalog, value: number): string {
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

interface ValueLine {
  readonly key: string
  readonly line: ReportLine
}

/** The default body: the window, then one line per series the device has. */
export function formatEnergyReportBody(
  texts: NcTextCatalog,
  report: EnergyReport,
  windowHours: number,
): string {
  const lines: string[] = [
    texts.text({
      key: 'device-report.energy.line.window',
      vars: { windowHours: String(windowHours) },
    }),
  ]
  const valueLines: readonly ValueLine[] = [
    { key: 'produced', line: report.producedKwh },
    { key: 'exported', line: report.exportedKwh },
    { key: 'imported', line: report.importedKwh },
    { key: 'house', line: report.houseKwh },
    { key: 'heatPump', line: report.heatPumpKwh },
  ]
  for (const { key, line } of valueLines) {
    if (line.kind === 'absent') continue
    lines.push(
      texts.text({
        key: `device-report.energy.line.${key}`,
        vars: { value: lineText(texts, line, 'kWh') },
      }),
    )
  }
  if (report.chargedKwh.kind !== 'absent' || report.dischargedKwh.kind !== 'absent') {
    const na = texts.text({ key: 'device-report.na' })
    lines.push(
      texts.text({
        key: 'device-report.energy.line.battery',
        vars: {
          charged: lineText(texts, report.chargedKwh, 'kWh', na),
          discharged: lineText(texts, report.dischargedKwh, 'kWh', na),
        },
      }),
    )
  }
  if ([report.socPct, report.storedKwh, report.capacityKwh].some((l) => l.kind !== 'absent')) {
    lines.push(
      texts.text({
        key: 'device-report.energy.line.state',
        vars: { detail: stateDetail(texts, report) },
      }),
    )
  }
  return lines.join('\n')
}
