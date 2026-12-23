import { describe, expect, it } from 'vitest'
import type { FanOscillationAxis } from '../../../capabilities/fan-control.cap.js'
import { oscillationControlsOf } from '../fan-oscillation.js'

const axis = (extra: Partial<FanOscillationAxis>): FanOscillationAxis => ({
  oscillating: true,
  angle: null,
  sweepFrom: null,
  sweepTo: null,
  min: null,
  max: null,
  step: null,
  minSpan: null,
  ...extra,
})

interface Vector {
  readonly name: string
  readonly limits: Pick<FanOscillationAxis, 'min' | 'max' | 'step' | 'minSpan'>
  readonly from: number
  readonly to: number
  /** span -> `from..to`; `*` marks the selected chip; absent = omitted. */
  readonly chips: Readonly<Record<number, string>>
}

const L = (min: number, max: number, step: number, minSpan: number | null) => ({
  min,
  max,
  step,
  minSpan,
})

const VECTORS: readonly Vector[] = [
  {
    name: 'A',
    limits: L(-75, 75, 5, 30),
    from: -45,
    to: 45,
    chips: { 60: '-30..30', 90: '-45..45*', 120: '-60..60' },
  },
  {
    name: 'B',
    limits: L(-30, 90, 5, 30),
    from: 0,
    to: 60,
    chips: { 60: '0..60*', 90: '-15..75', 120: '-30..90' },
  },
  {
    name: 'C shift',
    limits: L(-30, 90, 5, 30),
    from: 30,
    to: 90,
    chips: { 60: '30..90*', 90: '0..90', 120: '-30..90' },
  },
  {
    name: 'D tie',
    limits: L(-75, 75, 5, 30),
    from: -45,
    to: 0,
    chips: { 60: '-50..10', 90: '-65..25', 120: '-75..45' },
  },
  { name: 'E', limits: L(0, 90, 5, 30), from: 0, to: 90, chips: { 60: '15..75', 90: '0..90*' } },
  {
    name: 'F minSpan',
    limits: L(-90, 90, 5, 100),
    from: -60,
    to: 60,
    chips: { 120: '-60..60*', 180: '-90..90' },
  },
  { name: 'G step', limits: L(-70, 70, 7, null), from: -35, to: 35, chips: {} },
  {
    name: 'H edge',
    limits: L(-180, 180, 15, null),
    from: 135,
    to: 180,
    chips: { 60: '120..180', 90: '90..180', 120: '60..180', 180: '0..180' },
  },
  {
    name: 'I off grid',
    limits: L(-75, 75, 5, 30),
    from: -43,
    to: 47,
    chips: { 60: '-30..30', 90: '-45..45*', 120: '-60..60' },
  },
]

const chipText = (c: { sweepFrom: number; sweepTo: number; selected: boolean }): string =>
  `${c.sweepFrom}..${c.sweepTo}${c.selected ? '*' : ''}`

describe('oscillationControlsOf: span chips', () => {
  for (const v of VECTORS) {
    it(`vector ${v.name}`, () => {
      const c = oscillationControlsOf(axis({ ...v.limits, sweepFrom: v.from, sweepTo: v.to }))
      const got = Object.fromEntries(c.spans.map((s) => [s.span, chipText(s)]))
      expect(got).toEqual(v.chips)
      expect(c.spanOptions).toEqual(Object.keys(v.chips).map(Number))
    })
  }
  it('J: no sweep reading resolves nothing but still lists the spans that fit the limits', () => {
    const c = oscillationControlsOf(axis({ ...L(-75, 75, 5, 30), sweepFrom: null, sweepTo: 45 }))
    expect(c.spans).toEqual([])
    expect(c.from).toBeNull()
    expect(c.to).toBeNull()
    expect(c.spanOptions).toEqual([60, 90, 120])
  })
  it('K: unknown limits offer nothing, never an invented range', () => {
    for (const limits of [L(-75, 75, 5, 30)].flatMap((l) => [
      { ...l, min: null },
      { ...l, max: null },
      { ...l, step: null },
      { ...l, step: 0 },
      { ...l, min: 75, max: -75 },
    ])) {
      const c = oscillationControlsOf(
        axis({ ...limits, sweepFrom: -45, sweepTo: 45, angle: 10, oscillating: null }),
      )
      expect(c).toEqual({ spanOptions: [], spans: [], from: null, to: null, fixed: null })
    }
  })
})

describe('oscillationControlsOf: steppers', () => {
  const A = L(-75, 75, 5, 30)
  const steps = (from: number, to: number) => {
    const c = oscillationControlsOf(axis({ ...A, sweepFrom: from, sweepTo: to }))
    return [c.from?.minus, c.from?.plus, c.to?.minus, c.to?.plus]
  }
  it('moves to the next grid point', () => {
    expect(steps(-45, 45)).toEqual([-50, -40, 40, 50])
  })
  it('a press at a limit is disabled', () => {
    expect(steps(-75, 75)).toEqual([null, -70, 70, null])
  })
  it('keeps the narrowest sweep', () => {
    expect(steps(-15, 15)).toEqual([-20, null, null, 20])
  })
  it('an off-grid value first lands on the grid', () => {
    expect(steps(-43, 45)).toEqual([-45, -40, 40, 50])
  })
  it('a sweep already too narrow can only widen', () => {
    expect(steps(-10, 0)).toEqual([-30, null, null, 20])
  })
  it('the fixed angle', () => {
    const f = (angle: number) =>
      oscillationControlsOf(axis({ ...A, oscillating: false, angle })).fixed
    expect(f(0)).toEqual({ value: 0, minus: -5, plus: 5 })
    expect(f(75)).toEqual({ value: 75, minus: 70, plus: null })
  })
  it('groups follow the mode: a sweeping axis has no fixed angle, a fixed one no sweep', () => {
    const sweeping = oscillationControlsOf(
      axis({ ...A, oscillating: true, sweepFrom: -45, sweepTo: 45, angle: 0 }),
    )
    expect(sweeping.fixed).toBeNull()
    const fixed = oscillationControlsOf(
      axis({ ...A, oscillating: false, sweepFrom: -45, sweepTo: 45, angle: 0 }),
    )
    expect([fixed.spans, fixed.from, fixed.to]).toEqual([[], null, null])
    expect(fixed.fixed).not.toBeNull()
    const unknown = oscillationControlsOf(
      axis({ ...A, oscillating: null, sweepFrom: -45, sweepTo: 45, angle: 0 }),
    )
    expect(unknown.fixed).not.toBeNull()
    expect(unknown.from).not.toBeNull()
  })
})

describe('oscillationControlsOf: property', () => {
  let seed = 20260101
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] ?? xs[0]!
  const onGrid = (v: number, min: number, step: number): boolean => {
    const n = (v - min) / step
    return Math.abs(n - Math.round(n)) < 1e-6
  }

  it('every offered result is inside the limits, on the grid and wide enough', () => {
    for (let i = 0; i < 4000; i++) {
      const step = pick([1, 2.5, 5, 7, 10, 15])
      const min = pick([-180, -90, -75, -30, 0, 3])
      const max = min + step * Math.floor(2 + rnd() * 40) + pick([0, 0, step / 3])
      const minSpan = pick([null, 0, 30, 100, step])
      const a = axis({
        min,
        max,
        step,
        minSpan,
        oscillating: pick([true, false, null]),
        sweepFrom: pick([null, min - 20 + rnd() * (max - min + 40)]),
        sweepTo: pick([null, min - 20 + rnd() * (max - min + 40)]),
        angle: pick([null, min - 20 + rnd() * (max - min + 40)]),
      })
      const c = oscillationControlsOf(a)
      const floor = Math.max(minSpan ?? 0, step) - 1e-6
      const within = (v: number): boolean => v >= min - 1e-6 && v <= max + 1e-6
      for (const s of c.spans) {
        expect(within(s.sweepFrom) && within(s.sweepTo)).toBe(true)
        expect(onGrid(s.sweepFrom, min, step) && onGrid(s.sweepTo, min, step)).toBe(true)
        expect(s.sweepTo - s.sweepFrom).toBeGreaterThanOrEqual(minSpan ?? 0)
        expect(s.sweepTo - s.sweepFrom).toBeCloseTo(s.span, 6)
      }
      const from = a.sweepFrom
      const to = a.sweepTo
      for (const [dir, target] of [
        ['from-', c.from?.minus],
        ['from+', c.from?.plus],
      ] as const) {
        if (target === null || target === undefined || to === null) continue
        expect(within(target) && onGrid(target, min, step), dir).toBe(true)
        expect(to - target).toBeGreaterThanOrEqual(floor)
        expect(dir === 'from-' ? target < (from ?? 0) : target > (from ?? 0)).toBe(true)
      }
      for (const [dir, target] of [
        ['to-', c.to?.minus],
        ['to+', c.to?.plus],
      ] as const) {
        if (target === null || target === undefined || from === null) continue
        expect(within(target) && onGrid(target, min, step), dir).toBe(true)
        expect(target - from).toBeGreaterThanOrEqual(floor)
        expect(dir === 'to-' ? target < (to ?? 0) : target > (to ?? 0)).toBe(true)
      }
      for (const target of [c.fixed?.minus, c.fixed?.plus]) {
        if (target === null || target === undefined) continue
        expect(within(target) && onGrid(target, min, step)).toBe(true)
      }
    }
  })
})
