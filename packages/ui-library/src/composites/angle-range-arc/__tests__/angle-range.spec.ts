import { describe, expect, it } from 'vitest'
import {
  type AngleBounds,
  type AngleRange,
  angleToValue,
  applyPreset,
  isSymmetric,
  isValidRange,
  moveHandle,
  presetSpans,
  snapAngle,
  valueToAngle,
} from '../angle-range'

const B: AngleBounds = { min: -60, max: 60, step: 5, minSpan: 30 }

describe('snapAngle', () => {
  it('snaps to the step grid and the bounds', () => {
    expect(snapAngle(12, B)).toBe(10)
    expect(snapAngle(13, B)).toBe(15)
    expect(snapAngle(999, B)).toBe(60)
    expect(snapAngle(-999, B)).toBe(-60)
  })
  it('anchors the grid at min, not at zero', () => {
    expect(snapAngle(3, { ...B, min: 1 })).toBe(1)
    expect(snapAngle(4, { ...B, min: 1 })).toBe(6)
  })
})

describe('moveHandle (asymmetric)', () => {
  it('moves one handle and snaps it', () => {
    expect(moveHandle({ from: -20, to: 20 }, 'from', -37, B, false)).toEqual({ from: -35, to: 20 })
  })
  it('refuses a span below minSpan: the handle stops where the span reaches it', () => {
    expect(moveHandle({ from: -20, to: 20 }, 'from', 10, B, false)).toEqual({ from: -10, to: 20 })
    expect(moveHandle({ from: -20, to: 20 }, 'to', -10, B, false)).toEqual({ from: -20, to: 10 })
  })
  it('stays inside the bounds', () => {
    expect(moveHandle({ from: -20, to: 20 }, 'to', 500, B, false)).toEqual({ from: -20, to: 60 })
  })
  it('without a minSpan only the step applies', () => {
    const b = { ...B, minSpan: null }
    expect(moveHandle({ from: -20, to: 20 }, 'from', 20, b, false)).toEqual({ from: 20, to: 20 })
  })
})

describe('moveHandle (symmetric)', () => {
  it('moves both ends around the centre', () => {
    expect(moveHandle({ from: -20, to: 20 }, 'to', 40, B, true)).toEqual({ from: -40, to: 40 })
    expect(moveHandle({ from: -20, to: 20 }, 'from', -45, B, true)).toEqual({ from: -45, to: 45 })
  })
  it('keeps an off-centre centre and stops at the nearer bound', () => {
    expect(moveHandle({ from: 0, to: 30 }, 'to', 200, B, true)).toEqual({ from: -30, to: 60 })
  })
  it('refuses a span below minSpan', () => {
    expect(moveHandle({ from: -20, to: 20 }, 'to', 5, B, true)).toEqual({ from: -15, to: 15 })
  })
})

describe('isSymmetric', () => {
  it('is true when both ends sit equally around zero', () => {
    expect(isSymmetric({ from: -20, to: 20 })).toBe(true)
    expect(isSymmetric({ from: -20, to: 30 })).toBe(false)
  })
})

describe('presetSpans', () => {
  it('keeps the spans inside minSpan..range', () => {
    expect(presetSpans(B)).toEqual([30, 60, 90, 120])
    expect(presetSpans({ ...B, min: -30, max: 30 })).toEqual([30, 60])
    expect(presetSpans({ ...B, minSpan: 60 })).toEqual([60, 90, 120])
  })
  it('drops spans off the step grid', () => {
    expect(presetSpans({ ...B, step: 20 })).toEqual([60, 120])
  })
})

describe('applyPreset', () => {
  it('centres on the current centre', () => {
    expect(applyPreset({ from: -10, to: 10 }, 60, B)).toEqual({ from: -30, to: 30 })
  })
  it('shifts to fit the bounds', () => {
    expect(applyPreset({ from: 30, to: 60 }, 90, B)).toEqual({ from: -30, to: 60 })
  })
})

describe('angle <-> value geometry', () => {
  it('maps the middle of the bounds to 0 and scales a wide range into 180', () => {
    expect(valueToAngle(0, B)).toBe(0)
    expect(valueToAngle(60, B)).toBe(60)
    const wide = { ...B, min: 0, max: 360 }
    expect(valueToAngle(360, wide)).toBe(90)
    expect(valueToAngle(180, wide)).toBe(0)
  })
  it('is invertible', () => {
    expect(angleToValue(valueToAngle(35, B), B)).toBeCloseTo(35)
  })
})

const onGrid = (v: number, b: AngleBounds): boolean =>
  Math.abs((v - b.min) / b.step - Math.round((v - b.min) / b.step)) < 1e-9

describe('moveHandle never returns an invalid range', () => {
  const boundsTable: readonly AngleBounds[] = [
    { min: -60, max: 60, step: 5, minSpan: 30 },
    { min: -60, max: 55, step: 10, minSpan: 30 }, // the step does not divide the range
    { min: 0, max: 360, step: 7, minSpan: 30 },
    { min: -20, max: 20, step: 5, minSpan: 45 }, // the window is narrower than minSpan
    { min: -30, max: 30, step: 5, minSpan: null },
    { min: -45, max: 45, step: 15, minSpan: 30 },
  ]
  const ranges: readonly AngleRange[] = [
    { from: 35, to: 60 }, // odd centre (47.5)
    { from: 30, to: 55 },
    { from: -20, to: 20 },
    { from: -5, to: 5 },
    { from: 0, to: 0 },
    { from: -90, to: 90 }, // already outside the bounds
    { from: 10, to: 12.5 }, // already narrower than minSpan, off grid
  ]
  const targets = [-999, -61, -37, -12.5, -1, 0, 2.5, 13, 47, 59, 61, 999]

  it('returns the range it was given or a valid, on-grid one, in both modes', () => {
    let changed = 0
    for (const b of boundsTable) {
      for (const r of ranges) {
        for (const handle of ['from', 'to'] as const) {
          for (const symmetric of [false, true]) {
            for (const t of targets) {
              const next = moveHandle(r, handle, t, b, symmetric)
              const label = JSON.stringify({ b, r, handle, symmetric, t, next })
              if (next === r) continue
              changed += 1
              expect(isValidRange(next, b), label).toBe(true)
              if (symmetric || handle === 'from')
                expect(onGrid(next.from, b) || next.from === r.from, label).toBe(true)
              if (symmetric || handle === 'to')
                expect(onGrid(next.to, b) || next.to === r.to, label).toBe(true)
              if (symmetric) {
                const centre = Math.min(b.max, Math.max(b.min, (r.from + r.to) / 2))
                expect(Math.abs((next.from + next.to) / 2 - centre), label).toBeLessThanOrEqual(
                  b.step / 4 + 1e-9,
                )
              }
            }
          }
        }
      }
    }
    expect(changed).toBeGreaterThan(100)
  })

  it('puts both ends of an odd-centre symmetric move on the grid', () => {
    const b = boundsTable[0] as AngleBounds
    // 30..55 has the centre 42.5, off the 5 degree grid anchored at -60.
    expect(moveHandle({ from: 30, to: 55 }, 'to', 60, b, true)).toEqual({ from: 25, to: 60 })
    // 35..60 (centre 47.5) cannot be widened or kept at 30: nothing valid fits.
    const same = { from: 35, to: 60 }
    expect(moveHandle(same, 'from', 0, b, true)).toBe(same)
  })

  it('refuses when the window is narrower than minSpan', () => {
    const narrow = boundsTable[3] as AngleBounds
    const r = { from: -20, to: 20 }
    expect(moveHandle(r, 'from', 0, narrow, false)).toBe(r)
    expect(moveHandle(r, 'to', 0, narrow, true)).toBe(r)
  })

  it('refuses an asymmetric move whose limit falls outside the bounds', () => {
    const b = boundsTable[0] as AngleBounds
    const r = { from: -60, to: -50 }
    expect(moveHandle(r, 'from', 0, b, false)).toBe(r)
  })

  it('keeps presets on the grid when the step does not divide the range', () => {
    const b = boundsTable[1] as AngleBounds
    expect(presetSpans(b)).toEqual([30, 60, 90])
    const next = applyPreset({ from: 0, to: 30 }, 90, b)
    expect(next).toEqual({ from: -40, to: 50 })
    expect(applyPreset({ from: 0, to: 30 }, 120, b)).toEqual({ from: 0, to: 30 })
  })
})
