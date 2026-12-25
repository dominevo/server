/** One value out of several devices (planning#765): a missing reading is never taken for 0. */
import { describe, expect, it } from 'vitest'
import {
  type ComputedInputRead,
  computeCount,
  computedValueProblem,
  computeValue,
  readComputedValue,
  toneOf,
} from '../device-rule/computed-value.js'

const input = (name: string, deviceId: number) => ({
  name,
  deviceId,
  cap: 'temperature-sensor',
  path: 'temperature',
})
const THREE = [input('a', 1), input('b', 2), input('c', 3)]
const read = (...values: readonly (number | boolean | string | null)[]): ComputedInputRead[] =>
  values.map((value) => ({ value }))
const spec = (over: Readonly<Record<string, unknown>>) => ({ inputs: THREE, ...over })

const run = (value: unknown, reads: readonly ComputedInputRead[]) => {
  const parsed = readComputedValue(value)
  if (!parsed.ok) throw new Error(parsed.problem)
  if (parsed.spec.op === 'count') throw new Error('a count has no inputs')
  return computeValue(parsed.spec, reads, 0)
}

describe('a computed value', () => {
  it.each([
    ['sum', 30],
    ['mean', 10],
    ['median', 9],
    ['min', 6],
    ['max', 15],
  ])('works out the %s', (op, value) => {
    expect(run(spec({ op }), read(6, 15, 9))).toEqual({ value, used: 3, total: 3 })
  })

  it.each([
    ['mean', 12],
    ['median', 12],
    ['min', 9],
    ['max', 15],
  ])('gives the %s of what answered, and says how many did', (op, value) => {
    expect(run(spec({ op }), read(null, 15, 9))).toEqual({ value, used: 2, total: 3 })
  })

  it('gives no sum, difference or formula with a member missing', () => {
    const missing = { value: null, used: 2, total: 3, reason: 'unread' }
    expect(run(spec({ op: 'sum' }), read(null, 15, 9))).toEqual(missing)
    expect(run(spec({ op: 'formula', expr: 'a + b + c' }), read(null, 15, 9))).toEqual(missing)
    expect(
      run({ op: 'difference', inputs: THREE.slice(0, 2) }, read(20, null)),
    ).toEqual({ value: null, used: 1, total: 2, reason: 'unread' })
  })

  it('gives nothing, never 0, when nobody answered', () => {
    for (const op of ['mean', 'median', 'min', 'max', 'sum']) {
      expect(run(spec({ op }), read(null, null, null))).toEqual({
        value: null,
        used: 0,
        total: 3,
        reason: 'unread',
      })
    }
  })

  it('takes the second from the first', () => {
    expect(run({ op: 'difference', inputs: THREE.slice(0, 2) }, read(20, 5))).toEqual({
      value: 15,
      used: 2,
      total: 2,
    })
  })

  it('works out a formula, and says when it gives no number', () => {
    const inputs = THREE.slice(0, 2)
    expect(run({ op: 'formula', inputs, expr: '(a + b) * 2' }, read(1, 2)).value).toBe(6)
    expect(run({ op: 'formula', inputs, expr: 'a / b' }, read(1, 0))).toEqual({
      value: null,
      used: 2,
      total: 2,
      reason: 'formula',
    })
  })

  it('counts what matches, and nothing when nobody could be read', () => {
    expect(computeCount({ matched: 3, checked: 12, unread: 0 })).toEqual({
      value: 3,
      used: 12,
      total: 12,
    })
    expect(computeCount({ matched: 0, checked: 12, unread: 3 })).toEqual({
      value: 0,
      used: 9,
      total: 12,
    })
    expect(computeCount({ matched: 0, checked: 4, unread: 4 })).toEqual({
      value: null,
      used: 0,
      total: 4,
      reason: 'unread',
    })
    expect(computeCount({ matched: 0, checked: 0, unread: 0 }).value).toBe(0)
  })

  it('takes the tone of the last threshold it reached', () => {
    const thresholds = [
      { from: 10, tone: 'warning' as const },
      { from: 20, tone: 'danger' as const },
    ]
    expect([5, 10, 19, 20].map((value) => toneOf(value, thresholds))).toEqual([
      'normal',
      'warning',
      'warning',
      'danger',
    ])
    expect(toneOf(null, thresholds)).toBe('normal')
  })
})

describe('what is wrong with a computed value', () => {
  it.each<[string, unknown]>([
    ['an unknown operation', spec({ op: 'guess' })],
    ['no input', { op: 'sum', inputs: [] }],
    ['33 inputs', { op: 'sum', inputs: Array.from({ length: 33 }, (_, i) => input(`v${i}`, i)) }],
    ['a name used twice', { op: 'sum', inputs: [input('a', 1), input('a', 2)] }],
    ['the same value twice', { op: 'sum', inputs: [input('a', 1), input('b', 1)] }],
    ['a difference of three', spec({ op: 'difference' })],
    ['a formula of nothing', spec({ op: 'formula' })],
    ['a formula that does not parse', spec({ op: 'formula', expr: 'a +' })],
    ['a formula that names what is not there', spec({ op: 'formula', expr: 'a + z' })],
    ['a formula that remembers', spec({ op: 'formula', expr: 'count(a > 1, 5000)' })],
    ['a count without a rule', { op: 'count' }],
    ['a count of a bad rule', { op: 'count', rule: { kind: 'unicorn', test: 'any' } }],
    ['too many decimals', spec({ op: 'sum', decimals: 9 })],
    ['thresholds out of order', spec({ op: 'sum', thresholds: [{ from: 2, tone: 'danger' }, { from: 1, tone: 'warning' }] })],
    ['a path into a prototype', { op: 'sum', inputs: [{ ...input('a', 1), path: '__proto__.x' }] }],
  ])('refuses %s', (_name, value) => {
    expect(computedValueProblem(value)).toEqual(expect.any(String))
  })
})
