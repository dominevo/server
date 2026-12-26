/** A tile and a detail say WHAT they are, so a client never matches their words (planning#1422). */
import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device-type.js'
import { buildDraft, wire } from './hero-test-kit.js'

const idsOf = (type: string, slices: Record<string, unknown>) => {
  const { sideTiles } = wire(buildDraft(type, Object.keys(slices), slices))
  return [...sideTiles.left, ...sideTiles.right].map((tile) => tile.id)
}
const meter = {
  power: 40,
  voltage: 230,
  current: 0.2,
  powerFactor: 0.876,
  energy: 12,
  lastFetchedAt: 1,
}
const battery = { level: 80, voltage: 3.05, charging: 'none', sleeping: false, lastUpdated: 1 }

describe('what a tile says', () => {
  it('a tile that repeats a control has its id', () => {
    const { rows, sideTiles } = wire(
      buildDraft(DeviceType.Light, ['brightness'], { brightness: { level: 40, lastChangedAt: 1 } }),
    )
    const control = rows.flatMap((row) => row.controls).find((c) => c.kind === 'slider')
    expect(sideTiles.left.map((tile) => tile.id)).toEqual([control?.id])
  })
  it('a lock names the state and since when, which the headline already says', () => {
    const lock = { state: 'unlocked', lastChangedAt: 1_699_999_000_000 }
    expect(idsOf(DeviceType.Lock, { 'lock-control': lock })).toEqual(['lock.state', 'since'])
  })
  it('a meter names every detail, the power factor too', () => {
    const { consumption } = wire(
      buildDraft(DeviceType.Switch, ['power-meter'], { 'power-meter': meter }),
    )
    const detail = consumption?.kind === 'power' ? consumption.detail : []
    expect(detail.map(({ id, value }) => [id, value])).toEqual([
      ['energy', 12],
      ['voltage', 230],
      ['current', 0.2],
      ['power-factor', 0.88],
    ])
  })
  it('a battery says its volts beside its level, and alone', () => {
    const voltsOf = (slice: object) =>
      wire(buildDraft(DeviceType.Sensor, ['battery'], { battery: slice })).badges.map((b) => [
        b.value,
        b.volts,
      ])
    expect(voltsOf(battery)).toEqual([[80, 3.05]])
    expect(voltsOf({ ...battery, level: null })).toEqual([[null, 3.05]])
    expect(voltsOf({ ...battery, voltage: null })).toEqual([[80, undefined]])
  })
})
