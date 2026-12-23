import { describe, expect, it } from 'vitest'
import type { DeviceDetail, DeviceTile } from '@dominevo/types'
import { restrictOscillation } from '../restrict-tile.js'

const axis = {
  axis: 'horizontal',
  label: { key: 'k', params: {}, text: 'Horizontal' },
  icon: 'move-horizontal',
  oscillating: true,
  sweepFrom: -45,
  sweepTo: 45,
  angle: null,
  min: -75,
  max: 75,
  step: 5,
  minSpan: 30,
  spanOptions: [60, 90],
  toggle: null,
  spans: null,
  from: null,
  to: null,
  fixed: null,
} as const

const mirrorAxis = {
  on: true,
  sweeping: true,
  fixed: false,
  span: '90',
  from: '-45°',
  to: '+45°',
  angle: null,
  can: {
    fromMinus: true,
    fromPlus: true,
    toMinus: true,
    toPlus: true,
    angleMinus: false,
    anglePlus: false,
  },
}

function detail(withAxes: boolean): DeviceDetail {
  const tile = {
    oscillation: withAxes ? { on: true, horizontal: mirrorAxis } : { on: true },
  } as unknown as DeviceTile
  return {
    tile,
    facts: [],
    badges: [],
    rows: [
      {
        id: 'fan',
        icon: 'fan',
        label: null,
        status: null,
        pills: [],
        controls: [
          {
            kind: 'toggle',
            id: 'fan.oscillating',
            label: { key: 'k', params: {}, text: 'Oscillate' },
            on: true,
          },
        ],
      },
    ],
    ...(withAxes ? { oscillation: [axis] } : {}),
  }
}
const flagIn = (d: DeviceDetail): boolean =>
  d.rows.some((r) => r.controls.some((c) => c.id === 'fan.oscillating'))

describe('restrictOscillation', () => {
  it('a caller who may run both gets the detail unchanged', () => {
    const d = detail(true)
    expect(restrictOscillation(d, { axes: true, single: true })).toBe(d)
  })
  it('axes denied, flag allowed: no axes, no per-axis mirror, the flag stays (the design falls back)', () => {
    const r = restrictOscillation(detail(true), { axes: false, single: true })
    expect(r.oscillation).toBeUndefined()
    expect(r.tile.oscillation).toEqual({ on: true })
    expect(flagIn(r)).toBe(true)
  })
  it('flag denied, axes allowed: the axes stay, the flag control goes', () => {
    const r = restrictOscillation(detail(true), { axes: true, single: false })
    expect(r.oscillation).toHaveLength(1)
    expect(r.tile.oscillation?.horizontal).toBeDefined()
    expect(flagIn(r)).toBe(false)
  })
  it('both denied: nothing of the oscillation is left', () => {
    const r = restrictOscillation(detail(true), { axes: false, single: false })
    expect(r.oscillation).toBeUndefined()
    expect(r.tile.oscillation).toBeUndefined()
    expect(flagIn(r)).toBe(false)
  })
  it('a single-flag fan with the flag denied loses the mirror too', () => {
    const r = restrictOscillation(detail(false), { axes: true, single: false })
    expect(r.tile.oscillation).toBeUndefined()
    expect(flagIn(r)).toBe(false)
  })
})
