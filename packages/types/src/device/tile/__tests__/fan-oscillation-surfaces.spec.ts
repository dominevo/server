import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import {
  WIDGET_MAX_NODES,
  WidgetDesignSchema,
  type WidgetNode,
  type WidgetSizeClass,
  widgetNodeChildren,
} from '../../../schemas/widget-design.js'
import { DeviceType } from '../../device-type.js'
import { DeviceDetailSchema } from '../detail-schema.js'
import { levelSpecOf } from '../level-spec.js'
import { type DeviceDesignResult, projectDeviceDesign } from '../project-device-design.js'
import { projectDeviceDetail } from '../project-device-detail.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import { DeviceTileSchema } from '../tile-schema.js'
import { buildFixture, NOW } from './tile-fixtures.js'

const lookup = frameworkCatalogLookup('en')
const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }
const LIMITS = { min: -75, max: 75, step: 5, minSpan: 30 }
const horizontal = { oscillating: true, angle: null, sweepFrom: -45, sweepTo: 45, ...LIMITS }
const vertical = { oscillating: false, angle: 0, sweepFrom: -30, sweepTo: 30, ...LIMITS }

function fanSlices(axes: object | undefined, oscillating: boolean | null = true) {
  return {
    switch: { on: true, lastChangedAt: NOW },
    'fan-control': {
      speed: 60,
      preset: '',
      availablePresets: [],
      direction: null,
      oscillating,
      ...(axes === undefined ? {} : { oscillationAxes: axes }),
      lastChangedAt: NOW,
    },
  }
}

function surfaces(
  axes: object | undefined,
  opts: { canActuate?: boolean; oscillating?: boolean | null; online?: boolean } = {},
) {
  const model = buildFixture({
    label: 'fan',
    type: DeviceType.Fan,
    role: null,
    caps: ['fan-control', 'switch'],
    features: [],
    slices: fanSlices(axes, opts.oscillating),
    ...(opts.canActuate === undefined ? {} : { canActuate: opts.canActuate }),
    ...(opts.online === undefined ? {} : { online: opts.online }),
  })
  const draft = projectDeviceTile(model, ctx)
  const tile = resolveDeviceTile(draft, lookup)
  const detail = projectDeviceDetail(model, tile, lookup)
  const result = projectDeviceDesign({ deviceId: 7, detail, wired: new Set(), partIds: [], lookup })
  return { model, draft, tile, detail, result }
}

function walk(node: WidgetNode, visit: (node: WidgetNode) => void): void {
  visit(node)
  for (const child of widgetNodeChildren(node)) walk(child, visit)
}
function countNodes(root: WidgetNode): number {
  let n = 0
  walk(root, () => {
    n += 1
  })
  return n
}
function nodesOf(result: DeviceDesignResult, size: WidgetSizeClass): WidgetNode[] {
  const out: WidgetNode[] = []
  const tree = result.design.sizes[size]
  if (tree !== undefined) walk(tree, (n) => out.push(n))
  return out
}
const binds = (result: DeviceDesignResult, size: WidgetSizeClass): string[] =>
  nodesOf(result, size).flatMap((n) => (n.kind === 'controls' ? [n.bind] : []))

describe('the detail of a fan with oscillation axes', () => {
  const { detail } = surfaces({ horizontal, vertical })
  const [h, v] = detail.oscillation ?? []
  it('carries the axes with the controls computed now, and parses', () => {
    expect(DeviceDetailSchema.safeParse(detail).success).toBe(true)
    expect(detail.oscillation?.map((a) => a.axis)).toEqual(['horizontal', 'vertical'])
    expect(h?.toggle).toMatchObject({
      kind: 'buttons',
      buttons: [
        {
          id: 'fan.oscillation.horizontal',
          selected: true,
          command: {
            ref: { kind: 'device', deviceId: 7 },
            action: 'control:fan.oscillation.horizontal',
            operand: { kind: 'text', value: 'toggle' },
          },
        },
      ],
    })
    expect(h?.spans).toMatchObject({ kind: 'chips', selected: '90' })
    expect(h?.from).toMatchObject({
      kind: 'stepper',
      value: '-45°',
      minus: { command: { operand: { kind: 'step', value: -1 } } },
    })
    expect(h?.fixed).toBeNull()
    expect(v?.toggle).toMatchObject({ buttons: [{ selected: false }] })
    expect(v?.spans).toBeNull()
    expect(v?.fixed).toMatchObject({ kind: 'stepper', value: '0°' })
  })
  it('an old parser that does not know the field strips it', () => {
    const { oscillation, ...rest } = detail
    expect(oscillation).toBeDefined()
    expect(DeviceDetailSchema.safeParse(rest).success).toBe(true)
  })
  it('a fan with no axes has none', () => {
    expect(surfaces(undefined).detail.oscillation).toBeUndefined()
  })
  it('a stepper at a limit has no command on the blocked side', () => {
    const edge = surfaces({ horizontal: { ...horizontal, sweepFrom: -75, sweepTo: -15 } }).detail
    const from = edge.oscillation?.[0]?.from
    expect(from?.kind === 'stepper' && from.minus.command).toBeFalsy()
    expect(from?.kind === 'stepper' && from.plus.command).toBeTruthy()
  })
})

describe('the tile mirror of the oscillation', () => {
  it('reports per axis flags and words, and no commands', () => {
    const { tile } = surfaces({ horizontal, vertical })
    expect(DeviceTileSchema.safeParse(tile).success).toBe(true)
    expect(tile.v).toBe(1)
    expect(tile.oscillation).toEqual({
      on: true,
      horizontal: {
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
      },
      vertical: {
        on: false,
        sweeping: false,
        fixed: true,
        span: null,
        from: null,
        to: null,
        angle: '0°',
        can: {
          fromMinus: false,
          fromPlus: false,
          toMinus: false,
          toPlus: false,
          angleMinus: true,
          anglePlus: true,
        },
      },
    })
  })
  it('a single-flag fan mirrors the flag only', () => {
    expect(surfaces(undefined, { oscillating: false }).tile.oscillation).toEqual({ on: false })
  })
})

describe('the row units of a fan with axes', () => {
  it('one toggle per axis with absolute commands; the single flag stays without axes', () => {
    const { draft } = surfaces({ horizontal, vertical })
    const unit = draft.rowActions?.find((u) => u.id === 'oscillation')
    expect(unit?.parts.map((p) => p.type)).toEqual(['toggle', 'toggle'])
    expect(unit?.parts[0]).toMatchObject({
      on: true,
      turnOn: { command: { via: 'control', control: 'fan.oscillation.horizontal', operand: 'on' } },
      turnOff: {
        command: { via: 'control', control: 'fan.oscillation.horizontal', operand: 'off' },
      },
    })
    const single = surfaces(undefined).draft.rowActions?.find((u) => u.id === 'oscillation')
    expect(single?.parts[0]).toMatchObject({ turnOn: { command: { control: 'fan.oscillating' } } })
  })
})

describe('the design of a fan with oscillation', () => {
  it('M: a second extra with one toggle per axis, bound to the mirror', () => {
    const { result } = surfaces({ horizontal, vertical })
    expect(binds(result, 'm')).toContain('controls.extra.oscillation')
    expect(result.controls['extra.oscillation']).toMatchObject({
      kind: 'buttons',
      buttons: [
        { id: 'fan.oscillation.horizontal', selectedBind: 'tile.oscillation.horizontal.on' },
        { id: 'fan.oscillation.vertical', selectedBind: 'tile.oscillation.vertical.on' },
      ],
    })
  })
  it('L: per axis a toggle, a sweeping group and a fixed group, shown by the mirror', () => {
    const { result } = surfaces({ horizontal, vertical })
    const nodes = nodesOf(result, 'l')
    expect(
      nodes
        .filter((n) => n.kind === 'column' && n.showIf !== undefined)
        .map((n) => n.kind === 'column' && n.showIf),
    ).toEqual([
      'tile.oscillation.horizontal.sweeping',
      'tile.oscillation.horizontal.fixed',
      'tile.oscillation.vertical.sweeping',
      'tile.oscillation.vertical.fixed',
    ])
    expect(result.controls['osc.horizontal.spans']).toMatchObject({
      kind: 'chips',
      selectedBind: 'tile.oscillation.horizontal.span',
    })
    const from = result.controls['osc.horizontal.from']
    expect(from).toMatchObject({
      kind: 'stepper',
      value: '—',
      valueBind: 'tile.oscillation.horizontal.from',
      minus: { enabledBind: 'tile.oscillation.horizontal.can.fromMinus' },
      plus: { enabledBind: 'tile.oscillation.horizontal.can.fromPlus' },
    })
    expect(WidgetDesignSchema.safeParse(result.design).success).toBe(true)
    const l = result.design.sizes.l
    expect(l === undefined ? 0 : countNodes(l)).toBeLessThanOrEqual(WIDGET_MAX_NODES)
    expect(binds(result, 'l')).toContain('controls.osc.vertical.angle')
  })
  it('nothing is dropped from L by the node budget', () => {
    const { result } = surfaces({ horizontal, vertical })
    expect(binds(result, 'l').filter((b) => b.includes('osc.'))).toHaveLength(10)
  })
  it('an axis the device lacks leaves its nodes out, never hidden', () => {
    const { result } = surfaces({ horizontal })
    expect(binds(result, 'l').some((b) => b.includes('vertical'))).toBe(false)
    expect(JSON.stringify(result.design)).not.toContain('tile.oscillation.vertical')
  })
  it('unknown limits offer the toggle only', () => {
    const noLimits = {
      oscillating: true,
      angle: null,
      sweepFrom: null,
      sweepTo: null,
      min: null,
      max: null,
      step: null,
      minSpan: null,
    }
    const { result } = surfaces({ horizontal: noLimits })
    expect(binds(result, 'l')).toEqual(expect.arrayContaining(['controls.osc.horizontal.toggle']))
    expect(binds(result, 'l').some((b) => /\.(spans|from|to|angle)$/.test(b))).toBe(false)
  })
  it('a single-flag fan gets one button bound to the summary flag', () => {
    const { result } = surfaces(undefined)
    expect(result.controls['extra.oscillation']).toMatchObject({
      kind: 'buttons',
      buttons: [{ id: 'fan.oscillating', selectedBind: 'tile.oscillation.on' }],
    })
  })
  it('a fan with no oscillation at all draws none, and a caller who may not act none', () => {
    const none = surfaces(undefined, { oscillating: null })
    expect(none.result.controls['extra.oscillation']).toBeUndefined()
    expect(
      surfaces({ horizontal }, { canActuate: false }).result.controls['extra.oscillation'],
    ).toBeUndefined()
  })
  it('is state-free: a sweep, an angle or a switch change does not move the design', () => {
    const a = surfaces({ horizontal, vertical }).result
    const b = surfaces({
      horizontal: { ...horizontal, oscillating: false, angle: null, sweepFrom: -60, sweepTo: 20 },
      vertical: { ...vertical, oscillating: true, angle: 5, sweepFrom: -30, sweepTo: 40 },
    }).result
    expect(JSON.stringify(b.design)).toBe(JSON.stringify(a.design))
    expect(JSON.stringify(b.controls)).toBe(JSON.stringify(a.controls))
  })
  it('a reading going null or back never moves the design, commands or controls (a real fan reports the fixed angle while sweeping, off the grid)', () => {
    const none = { oscillating: null, angle: null, sweepFrom: null, sweepTo: null }
    const full = { oscillating: true, angle: 12, sweepFrom: -45, sweepTo: 45 }
    const states = [
      full,
      { ...full, oscillating: false },
      { ...full, angle: null },
      { ...full, sweepFrom: null, sweepTo: null },
      { oscillating: null, angle: 12, sweepFrom: -45, sweepTo: 45 },
      { ...none, oscillating: false, angle: 0 },
      { ...none, oscillating: true },
    ]
    const designs = states.map(
      (st) => surfaces({ horizontal: { ...LIMITS, ...st }, vertical }).result,
    )
    const [first, ...rest] = designs
    for (const r of rest) {
      expect(JSON.stringify(r.design)).toBe(JSON.stringify(first?.design))
      expect(JSON.stringify(r.controls)).toBe(JSON.stringify(first?.controls))
      expect(JSON.stringify(r.commands)).toBe(JSON.stringify(first?.commands))
    }
  })
  it('an angle off the grid steps to the next grid point either way', () => {
    const { detail } = surfaces({
      horizontal: { ...horizontal, oscillating: false, angle: 12, sweepFrom: null, sweepTo: null },
    })
    expect(detail.oscillation?.[0]?.fixed).toMatchObject({ value: '+12°' })
    expect(detail.tile.oscillation?.horizontal).toMatchObject({ angle: '+12°', fixed: true })
  })
  it('an offline fan draws no oscillation node, as every other kind drops its extras', () => {
    const { result } = surfaces({ horizontal, vertical }, { online: false })
    expect(JSON.stringify(result.design)).not.toContain('oscillation')
    expect(Object.keys(result.controls).some((k) => k.includes('osc'))).toBe(false)
  })
  it('a fan whose axes all report no switch keeps the single toggle in its row', () => {
    const none = { ...LIMITS, oscillating: null, angle: null, sweepFrom: null, sweepTo: null }
    const { draft } = surfaces({ horizontal: { ...none, angle: 0 } })
    const unit = draft.rowActions?.find((u) => u.id === 'oscillation')
    expect(unit?.parts[0]).toMatchObject({ turnOn: { command: { control: 'fan.oscillating' } } })
  })
  it('the fan spec names the oscillation extra after the speed', () => {
    expect(levelSpecOf('fan', 'fan')?.extras).toEqual(['speed', 'oscillation'])
  })
})
