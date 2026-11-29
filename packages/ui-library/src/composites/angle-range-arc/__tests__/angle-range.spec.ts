import { describe, expect, it } from 'vitest'
import {
  type AngleBounds,
  angleToValue,
  applyPreset,
  isSymmetric,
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
