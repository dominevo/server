import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device-type.js'
import { resolveControlCall } from '../../tile/tile-sources.js'
import { build, buildDraft, rowOf } from './hero-test-kit.js'

const LIMITS = { min: -75, max: 75, step: 5, minSpan: 30 }
const horizontal = {
  oscillating: true,
  angle: null,
  sweepFrom: -45,
  sweepTo: 45,
  ...LIMITS,
}
const vertical = { oscillating: false, angle: 0, sweepFrom: -30, sweepTo: 30, ...LIMITS }

const fan = (axes: object | undefined, extra: object = {}) => ({
  'fan-control': {
    speed: 60,
    preset: '',
    availablePresets: [],
    direction: null,
    oscillating: true,
    ...(axes === undefined ? {} : { oscillationAxes: axes }),
    lastChangedAt: 0,
    ...extra,
  },
})
const caps = ['fan-control']
const draft = (slices: object, online = true) =>
  buildDraft(DeviceType.Fan, caps, slices as Record<string, unknown>, [], online)

describe('the hero model of a fan with oscillation axes', () => {
  it('lists the axes the device reports, in order, with the hub computed controls', () => {
    const m = build(DeviceType.Fan, caps, fan({ horizontal, vertical }))
    expect(m.oscillation?.map((a) => a.axis)).toEqual(['horizontal', 'vertical'])
    const [h, v] = m.oscillation ?? []
    expect(h?.label.en).toBe('Horizontal')
    expect(h?.icon).toBe('move-horizontal')
    expect(v?.icon).toBe('move-vertical')
    expect(h?.spans.map((s) => s.span)).toEqual([60, 90, 120])
    expect(h?.from).toEqual({ value: -45, minus: -50, plus: -40 })
    expect(h?.fixed).toBeNull()
    expect(v?.spans).toEqual([])
    expect(v?.from).toBeNull()
    expect(v?.fixed).toEqual({ value: 0, minus: -5, plus: 5 })
    expect(v?.spanOptions).toEqual([60, 90, 120])
  })
  it('keeps the single toggle in the row, for apps that do not know the axes', () => {
    const m = build(DeviceType.Fan, caps, fan({ horizontal }))
    expect(
      rowOf(m, 'fan').controls.map((c) => (c.kind === 'action' ? c.action.id : c.id)),
    ).toContain('fan.oscillating')
  })
  it('a null axis is not listed, one axis lists one, an axis reporting nothing is absent', () => {
    expect(
      build(DeviceType.Fan, caps, fan({ horizontal, vertical: null })).oscillation,
    ).toHaveLength(1)
    const empty = { ...LIMITS, oscillating: null, angle: null, sweepFrom: null, sweepTo: null }
    expect(
      build(DeviceType.Fan, caps, fan({ horizontal: empty, vertical: null })).oscillation,
    ).toBeUndefined()
  })
  it('a fan without axes has no oscillation field, and an offline one hides it', () => {
    expect(build(DeviceType.Fan, caps, fan(undefined)).oscillation).toBeUndefined()
    expect(build(DeviceType.Fan, caps, fan({ horizontal }), [], false).oscillation).toBeUndefined()
  })
  it('unknown limits keep only what is reported: no invented range', () => {
    const m = build(
      DeviceType.Fan,
      caps,
      fan({ horizontal: { ...horizontal, min: null, max: null, step: null, minSpan: null } }),
    )
    const [h] = m.oscillation ?? []
    expect(h).toMatchObject({
      oscillating: true,
      spanOptions: [],
      spans: [],
      from: null,
      to: null,
      fixed: null,
    })
  })
})

describe('running an oscillation control against the model as it is now', () => {
  const run = (slices: object, id: string, value: number | string | undefined) =>
    resolveControlCall(draft(slices), id, value)
  const args = (r: ReturnType<typeof resolveControlCall>) =>
    r.ok ? [r.call.cap, r.call.method, r.call.args] : r.reason

  it('on, off and toggle set only the switch', () => {
    const s = fan({ horizontal, vertical })
    expect(args(run(s, 'fan.oscillation.horizontal', 'off'))).toEqual([
      'fan-control',
      'setOscillationAxis',
      { axis: 'horizontal', oscillating: false },
    ])
    expect(args(run(s, 'fan.oscillation.vertical', 'on'))).toEqual([
      'fan-control',
      'setOscillationAxis',
      { axis: 'vertical', oscillating: true },
    ])
    expect(args(run(s, 'fan.oscillation.horizontal', 'toggle'))[2]).toEqual({
      axis: 'horizontal',
      oscillating: false,
    })
    expect(args(run(s, 'fan.oscillation.vertical', 'toggle'))[2]).toEqual({
      axis: 'vertical',
      oscillating: true,
    })
  })
  it('a span chip sends the sweep the hub resolves now, not the one the widget saw', () => {
    expect(args(run(fan({ horizontal }), 'fan.oscillation.horizontal.span', '60'))[2]).toEqual({
      axis: 'horizontal',
      sweepFrom: -30,
      sweepTo: 30,
    })
    const moved = { ...horizontal, sweepFrom: 0, sweepTo: 60 }
    expect(
      args(run(fan({ horizontal: moved }), 'fan.oscillation.horizontal.span', '60'))[2],
    ).toEqual({
      axis: 'horizontal',
      sweepFrom: 0,
      sweepTo: 60,
    })
  })
  it('steppers send one field', () => {
    const s = fan({ horizontal, vertical })
    expect(args(run(s, 'fan.oscillation.horizontal.from', -1))[2]).toEqual({
      axis: 'horizontal',
      sweepFrom: -50,
    })
    expect(args(run(s, 'fan.oscillation.horizontal.to', 1))[2]).toEqual({
      axis: 'horizontal',
      sweepTo: 50,
    })
    expect(args(run(s, 'fan.oscillation.vertical.angle', 1))[2]).toEqual({
      axis: 'vertical',
      angle: 5,
    })
  })
  it('malformed values are invalid-value', () => {
    const s = fan({ horizontal })
    expect(run(s, 'fan.oscillation.horizontal', 'maybe')).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
    expect(run(s, 'fan.oscillation.horizontal.span', '75')).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
    expect(run(s, 'fan.oscillation.horizontal.span', 90)).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
    expect(run(s, 'fan.oscillation.horizontal.from', 2)).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
    expect(run(s, 'fan.oscillation.horizontal.angle', 'up')).toEqual({
      ok: false,
      reason: 'invalid-value',
    })
  })
  it('a control no longer offered is stale', () => {
    const atLimit = { ...horizontal, sweepFrom: -75 }
    expect(run(fan({ horizontal: atLimit }), 'fan.oscillation.horizontal.from', -1)).toEqual({
      ok: false,
      reason: 'stale',
    })
    expect(run(fan({ horizontal }), 'fan.oscillation.horizontal.angle', 1)).toEqual({
      ok: false,
      reason: 'stale',
    })
    expect(
      run(
        fan({ horizontal: { ...horizontal, oscillating: false } }),
        'fan.oscillation.horizontal.span',
        '60',
      ),
    ).toEqual({ ok: false, reason: 'stale' })
    expect(
      run(
        fan({ horizontal: { ...horizontal, min: null } }),
        'fan.oscillation.horizontal.span',
        '60',
      ),
    ).toEqual({ ok: false, reason: 'stale' })
    expect(run(fan({ horizontal }), 'fan.oscillation.vertical', 'on')).toEqual({
      ok: false,
      reason: 'stale',
    })
    expect(run(fan(undefined), 'fan.oscillation.horizontal', 'on')).toEqual({
      ok: false,
      reason: 'stale',
    })
    expect(
      run(
        fan({ horizontal: { ...horizontal, oscillating: null } }),
        'fan.oscillation.horizontal',
        'on',
      ),
    ).toEqual({ ok: false, reason: 'stale' })
  })
  it('a caller that may not act on the fan gets stale', () => {
    const readOnly = buildDraft(DeviceType.Fan, caps, fan({ horizontal }), [], true)
    const gated = { ...readOnly, gated: ['fan'] }
    expect(resolveControlCall(gated, 'fan.oscillation.horizontal', 'on')).toEqual({
      ok: false,
      reason: 'stale',
    })
  })
  it('the single toggle takes toggle, and only a fan id does', () => {
    expect(args(run(fan(undefined, { oscillating: true }), 'fan.oscillating', 'toggle'))).toEqual([
      'fan-control',
      'setOscillating',
      { oscillating: false },
    ])
    expect(
      args(run(fan(undefined, { oscillating: false }), 'fan.oscillating', 'toggle'))[2],
    ).toEqual({ oscillating: true })
    const lock = buildDraft(DeviceType.Lock, ['lock-control'], {
      'lock-control': { state: 'locked', lastChangedAt: 0 },
    })
    expect(resolveControlCall(lock, 'lock.lock', 'toggle')).not.toMatchObject({ ok: true })
  })
})
