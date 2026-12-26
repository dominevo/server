/**
 * The percentage figures of an energy summary (planning#502) — pure formulas over
 * kWh totals that are each a number or null.
 *
 * Every share is computed only when ALL its inputs are numbers and its
 * denominator is positive; otherwise it is null WITH a reason (D393): a missing
 * input never reads as 0, and a zero denominator never becomes 0 % or NaN.
 *
 * House consumption is split by where the energy came from. The balance the
 * house draws is `produced + imported - exported + discharged - charged`, so its
 * sources are exactly: solar used directly (`produced - exported - charged`),
 * the battery (`discharged`) and the grid (`imported`). The three add up to the
 * house.
 */

export type ShareNullReason =
  /** An input the formula needs is not a number (absent, unreadable or unrecorded). */
  | 'missing-input'
  /** The denominator is zero or negative: there is nothing to take a share of. */
  | 'no-denominator'
  /** The inputs contradict each other (a source came out negative, or they do not add up). */
  | 'inconsistent-inputs'
  /** The device has no such part (no heat pump, no source of its own): nothing to compute, draw or log. */
  | 'absent'

export type Share =
  | { readonly value: number; readonly reason: null }
  | { readonly value: null; readonly reason: ShareNullReason }

export interface ShareInputs {
  readonly producedKwh: number | null
  readonly exportedKwh: number | null
  readonly importedKwh: number | null
  readonly houseKwh: number | null
  readonly heatPumpKwh: number | null
  /** False when the device has no heat pump at all: its share is `absent`, not a failed read. */
  readonly hasHeatPump: boolean
  /** False when it neither produces nor stores: self-sufficiency would only ever say 0. */
  readonly hasOwnSource?: boolean
  readonly chargedKwh: number | null
  readonly dischargedKwh: number | null
}

export interface EnergyShares {
  /** Solar energy used by the house directly, as a share of house consumption. */
  readonly houseFromSolarPct: Share
  readonly houseFromBatteryPct: Share
  readonly houseFromGridPct: Share
  readonly heatPumpOfHousePct: Share
  readonly exportOfProductionPct: Share
  /** 1 - import / house. */
  readonly selfSufficiencyPct: Share
}

const nullShare = (reason: ShareNullReason): Share => ({ value: null, reason })
const valueShare = (value: number): Share => ({ value, reason: null })

/** `part / whole` in percent, given both are numbers and the whole is positive. */
function ratioPct(part: number | null, whole: number | null): Share {
  if (part === null || whole === null) return nullShare('missing-input')
  if (!(whole > 0)) return nullShare('no-denominator')
  if (part < 0) return nullShare('inconsistent-inputs')
  return valueShare((part / whole) * 100)
}

/** The most the sources may miss 100 by: they are worked out from rounded counters. */
const SOURCES_TOLERANCE_PCT = 1

/**
 * The sources of the house, or none of them: a battery filled from the grid makes them add up to
 * more than the house, and nothing says which one is wrong.
 */
function agreeingSources(sources: readonly [Share, Share, Share]): readonly [Share, Share, Share] {
  const values = sources.flatMap(({ value }) => (value === null ? [] : [value]))
  const total = values.reduce((sum, own) => sum + own, 0)
  const isAll = values.length === sources.length
  const disagree =
    sources.some(({ reason }) => reason === 'inconsistent-inputs') ||
    total > 100 + SOURCES_TOLERANCE_PCT ||
    (isAll && total < 100 - SOURCES_TOLERANCE_PCT)
  const none = nullShare('inconsistent-inputs')
  if (disagree) return [none, none, none]
  const capped = (share: Share): Share =>
    share.value === null ? share : valueShare(Math.min(100, share.value))
  return [capped(sources[0]), capped(sources[1]), capped(sources[2])]
}

/**
 * The sun the house used directly. A little under 0 is 0: on a dark day the meters of the grid
 * count a trace of export that the sun did not make.
 */
function solarDirectOf(input: ShareInputs): number | null {
  const { producedKwh, exportedKwh, chargedKwh, houseKwh } = input
  if (producedKwh === null || exportedKwh === null || chargedKwh === null) return null
  const direct = producedKwh - exportedKwh - chargedKwh
  const trace = ((houseKwh ?? 0) * SOURCES_TOLERANCE_PCT) / 100
  return direct < 0 && -direct <= trace ? 0 : direct
}

export function computeEnergyShares(input: ShareInputs): EnergyShares {
  const { producedKwh, exportedKwh, importedKwh, houseKwh, heatPumpKwh } = input
  const solarDirect = solarDirectOf(input)

  const selfSufficiency: Share = (() => {
    if (input.hasOwnSource === false) return nullShare('absent')
    if (importedKwh === null || houseKwh === null) return nullShare('missing-input')
    if (!(houseKwh > 0)) return nullShare('no-denominator')
    if (importedKwh < 0) return nullShare('inconsistent-inputs')
    // Import above the house's draw (a battery filled from the grid) is 0 % self-sufficient, not negative.
    return valueShare(Math.max(0, (1 - importedKwh / houseKwh) * 100))
  })()

  const [houseFromSolarPct, houseFromBatteryPct, houseFromGridPct] = agreeingSources([
    ratioPct(solarDirect, houseKwh),
    ratioPct(input.dischargedKwh, houseKwh),
    ratioPct(importedKwh, houseKwh),
  ])
  return {
    houseFromSolarPct,
    houseFromBatteryPct,
    houseFromGridPct,
    heatPumpOfHousePct: input.hasHeatPump ? ratioPct(heatPumpKwh, houseKwh) : nullShare('absent'),
    exportOfProductionPct: ratioPct(exportedKwh, producedKwh),
    selfSufficiencyPct: selfSufficiency,
  }
}
