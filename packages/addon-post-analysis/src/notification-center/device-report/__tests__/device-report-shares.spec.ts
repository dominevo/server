import { describe, expect, it } from 'vitest'
import { computeEnergyShares, type ShareInputs } from '../device-report-shares.js'

const base: ShareInputs = {
  producedKwh: 20,
  exportedKwh: 6,
  importedKwh: 4,
  // 20 + 4 - 6 + 3 - 5
  houseKwh: 16,
  heatPumpKwh: 4,
  hasHeatPump: true,
  chargedKwh: 5,
  dischargedKwh: 3,
}

describe('computeEnergyShares', () => {
  it('splits the house into solar, battery and grid sources that add up to 100', () => {
    const s = computeEnergyShares(base)
    // solar direct = 20 - 6 - 5 = 9 of 16
    expect(s.houseFromSolarPct).toEqual({ value: 56.25, reason: null })
    expect(s.houseFromBatteryPct).toEqual({ value: 18.75, reason: null })
    expect(s.houseFromGridPct).toEqual({ value: 25, reason: null })
    const sum = [s.houseFromSolarPct, s.houseFromBatteryPct, s.houseFromGridPct].reduce(
      (acc, x) => acc + (x.value ?? Number.NaN),
      0,
    )
    expect(sum).toBeCloseTo(100)
  })

  it('heat pump of house, export of production, self-sufficiency', () => {
    const s = computeEnergyShares(base)
    expect(s.heatPumpOfHousePct).toEqual({ value: 25, reason: null })
    expect(s.exportOfProductionPct).toEqual({ value: 30, reason: null })
    expect(s.selfSufficiencyPct).toEqual({ value: 75, reason: null })
  })

  it('a null input makes every share that needs it null with missing-input, never 0', () => {
    const s = computeEnergyShares({ ...base, importedKwh: null })
    expect(s.houseFromGridPct).toEqual({ value: null, reason: 'missing-input' })
    expect(s.selfSufficiencyPct).toEqual({ value: null, reason: 'missing-input' })
    // Unrelated shares survive.
    expect(s.exportOfProductionPct.value).toBe(30)
    expect(s.heatPumpOfHousePct.value).toBe(25)
  })

  it('a null house nulls everything divided by it', () => {
    const s = computeEnergyShares({ ...base, houseKwh: null })
    for (const share of [
      s.houseFromSolarPct,
      s.houseFromBatteryPct,
      s.houseFromGridPct,
      s.heatPumpOfHousePct,
      s.selfSufficiencyPct,
    ]) {
      expect(share).toEqual({ value: null, reason: 'missing-input' })
    }
  })

  it('solar direct needs produced, exported and charged', () => {
    expect(computeEnergyShares({ ...base, chargedKwh: null }).houseFromSolarPct).toEqual({
      value: null,
      reason: 'missing-input',
    })
    expect(computeEnergyShares({ ...base, producedKwh: null }).houseFromSolarPct.reason).toBe(
      'missing-input',
    )
  })

  it('a zero denominator is no-denominator, not 0 % and not NaN', () => {
    const noHouse = computeEnergyShares({ ...base, houseKwh: 0 })
    expect(noHouse.heatPumpOfHousePct).toEqual({ value: null, reason: 'no-denominator' })
    expect(noHouse.selfSufficiencyPct).toEqual({ value: null, reason: 'no-denominator' })
    const noSun = computeEnergyShares({ ...base, producedKwh: 0 })
    expect(noSun.exportOfProductionPct).toEqual({ value: null, reason: 'no-denominator' })
  })

  it('a source that comes out negative is inconsistent, not a negative percentage', () => {
    const s = computeEnergyShares({ ...base, exportedKwh: 18 })
    expect(s.houseFromSolarPct).toEqual({ value: null, reason: 'inconsistent-inputs' })
  })

  it('sources that do not add up to the house are inconsistent, all of them', () => {
    // The grid filled the battery: 12 kWh came in, the house used 10.
    const s = computeEnergyShares({
      ...base,
      producedKwh: 2,
      exportedKwh: 0,
      importedKwh: 12,
      houseKwh: 10,
      chargedKwh: 5,
      dischargedKwh: 1,
    })
    for (const share of [s.houseFromSolarPct, s.houseFromBatteryPct, s.houseFromGridPct]) {
      expect(share).toEqual({ value: null, reason: 'inconsistent-inputs' })
    }
  })

  it('self-sufficiency never goes below 0 when the grid filled the battery', () => {
    const s = computeEnergyShares({ ...base, importedKwh: 30 })
    expect(s.selfSufficiencyPct).toEqual({ value: 0, reason: null })
  })
})

describe('heat pump share: absent is not a failed read', () => {
  it('a device with no heat pump has an ABSENT share, not a missing-input one', () => {
    const s = computeEnergyShares({ ...base, heatPumpKwh: null, hasHeatPump: false })
    expect(s.heatPumpOfHousePct).toEqual({ value: null, reason: 'absent' })
  })

  it('a heat pump whose reading is missing stays null with a reason', () => {
    const s = computeEnergyShares({ ...base, heatPumpKwh: null, hasHeatPump: true })
    expect(s.heatPumpOfHousePct).toEqual({ value: null, reason: 'missing-input' })
  })

  it('a trace of export on a dark day is no contradiction', () => {
    const dark = {
      producedKwh: 0,
      importedKwh: 12,
      chargedKwh: 0,
      dischargedKwh: 0,
      heatPumpKwh: null,
      hasHeatPump: false,
    }
    const shares = computeEnergyShares({ ...dark, exportedKwh: 0.1, houseKwh: 11.9 })
    expect(shares.houseFromSolarPct.value).toBe(0)
    expect(shares.houseFromGridPct.value).toBe(100)
    const real = computeEnergyShares({ ...dark, exportedKwh: 1, houseKwh: 11 })
    expect(real.houseFromSolarPct.reason).toBe('inconsistent-inputs')
  })
})
