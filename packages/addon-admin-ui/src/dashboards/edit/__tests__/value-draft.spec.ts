/** What a computed value is while it is being written, and what is stored of it. */
import { readComputedValue } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  deltaOrReading,
  nextThreshold,
  readingsOf,
  removedReadings,
  START_VALUE,
  storedValueOf,
  VALUE_OPS,
  withOp,
  withoutRemoved,
  withReadings,
} from '../value-draft'

const power = (deviceId: number) => ({ deviceId, cap: 'power-meter', path: 'power' })
const sumOf = (...ids: number[]) => withReadings(START_VALUE, ids.map(power))

it('starts without readings, which is not yet a value', () => {
  expect(readComputedValue(storedValueOf(START_VALUE)).ok).toBe(false)
  expect(readComputedValue(storedValueOf(sumOf(1))).ok).toBe(true)
})

it('names each reading once, and a reading that stays keeps its name', () => {
  const three = sumOf(1, 2, 3)
  expect(readingsOf(three).map(({ name }) => name)).toEqual(['a', 'b', 'c'])
  const changed = withReadings(three, [power(2), power(3), power(4)])
  expect(readingsOf(changed).map(({ name, deviceId }) => [name, deviceId])).toEqual([
    ['b', 2],
    ['c', 3],
    ['a', 4],
  ])
})

it('names as many readings as a value may have', () => {
  const many = sumOf(...Array.from({ length: 32 }, (_, i) => i + 1))
  expect(readComputedValue(storedValueOf(many))).toMatchObject({ ok: true })
})

it('passes over a device that was picked without a reading', () => {
  expect(readingsOf(withReadings(START_VALUE, [{ deviceId: 1 }, power(2)]))).toHaveLength(1)
})

it('every calculation is one the hub takes', () => {
  for (const op of VALUE_OPS) {
    const stored = storedValueOf(withOp(sumOf(1, 2), op))
    expect(readComputedValue(stored)).toMatchObject({ ok: true })
  }
})

describe('another calculation', () => {
  const colours = { thresholds: [{ from: 1500, tone: 'warning' }], unit: 'kW', decimals: 2 }

  it('keeps unit and colours between two of the same readings', () => {
    expect(withOp({ ...sumOf(1), ...colours }, 'mean')).toMatchObject(colours)
  })

  it('a count does not take the colours of a power, and the readings come back after it', () => {
    const count = withOp({ ...sumOf(1), ...colours }, 'count')
    expect(count).not.toHaveProperty('thresholds')
    expect(storedValueOf(count)).toEqual({ op: 'count', rule: { kind: 'light', test: 'active' } })
    expect(readingsOf(withOp(count, 'sum'))).toHaveLength(1)
  })
})

describe('what is stored', () => {
  it('has the thresholds from the lowest, and none when there is none', () => {
    const [low, high] = [
      { from: 1, tone: 'warning' },
      { from: 2, tone: 'danger' },
    ]
    expect(storedValueOf({ ...sumOf(1), thresholds: [high, low] })['thresholds']).toEqual([
      low,
      high,
    ])
    expect(storedValueOf({ ...sumOf(1), thresholds: [] })).not.toHaveProperty('thresholds')
  })

  it('keeps the name, and what this version does not know', () => {
    expect(storedValueOf({ ...sumOf(1), title: 'House', later: 1 })).toMatchObject({
      title: 'House',
      later: 1,
    })
  })
})

it('a formula starts from the sum of the readings, and what was written comes back', () => {
  const formula = withOp(sumOf(1, 2), 'formula')
  expect(formula['expr']).toBe('a + b')
  const written = { ...formula, expr: '(a - b) / 1000' }
  expect(withOp(withOp(written, 'sum'), 'formula')['expr']).toBe('(a - b) / 1000')
  expect(storedValueOf(withOp(written, 'sum'))).not.toHaveProperty('expr')
})

it('a threshold on a difference has no offset: 10 °C apart is 18 °F apart', () => {
  expect(deltaOrReading('difference', 10, '°C', '°F')).toBeCloseTo(18)
  expect(deltaOrReading('mean', 10, '°C', '°F')).toBeCloseTo(50)
})

it('a new threshold is above the others, the first at what the value is now', () => {
  expect(nextThreshold([], 1.84)).toEqual({ from: 2, tone: 'warning' })
  expect(nextThreshold([], null)).toEqual({ from: 0, tone: 'warning' })
  expect(nextThreshold([3], 1)).toEqual({ from: 4, tone: 'danger' })
})

describe('a reading whose device was removed', () => {
  const [first, ...others] = readingsOf(sumOf(1, 2))
  const config = { ...START_VALUE, inputs: [{ ...first, deviceId: null }, ...others] }

  it('keeps its place whatever is picked, so that no sum becomes smaller unnoticed', () => {
    const next = withReadings(config, [power(2), power(3)])
    expect(readingsOf(next).map(({ name, deviceId }) => [name, deviceId])).toEqual([
      ['a', null],
      ['b', 2],
      ['c', 3],
    ])
    expect(readComputedValue(storedValueOf(next)).ok).toBe(true)
  })

  it('goes when the person says so', () => {
    expect(removedReadings(config)).toBe(1)
    expect(readingsOf(withoutRemoved(config)).map(({ deviceId }) => deviceId)).toEqual([2])
  })
})
