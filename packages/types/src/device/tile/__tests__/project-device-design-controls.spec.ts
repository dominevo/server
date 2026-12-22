import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import {
  WIDGET_MAX_NODES,
  WidgetDesignSchema,
  type WidgetNode,
  type WidgetSizeClass,
  widgetNodeChildren,
} from '../../../schemas/widget-design.js'
import type { DetailRow, DeviceDetail } from '../detail-schema.js'
import { LEVEL_READINGS, levelSpecOf } from '../level-spec.js'
import { type DeviceDesignResult, projectDeviceDesign, wiredKey } from '../project-device-design.js'
import { projectDeviceDetail } from '../project-device-detail.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import { tileIdentityOf } from '../tile-identity.js'
import { resolveControlCall, resolveTileCall } from '../tile-sources.js'
import type { TileKind } from '../tile-vocabulary.js'
import { type WidgetControl, WidgetControlSchema } from '../widget-control.js'
import { buildFixture, TILE_FIXTURES } from './tile-fixtures.js'

const lookup = frameworkCatalogLookup('en')
const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }
const SIZES: readonly WidgetSizeClass[] = ['s', 'm', 'l', 'row']
const wiredAll = new Set(
  Object.values(LEVEL_READINGS).map((reading) => wiredKey(reading.cap, reading.path)),
)

function walk(node: WidgetNode, visit: (node: WidgetNode) => void): void {
  visit(node)
  for (const child of widgetNodeChildren(node)) walk(child, visit)
}
function nodesOf(result: DeviceDesignResult, size: WidgetSizeClass): WidgetNode[] {
  const out: WidgetNode[] = []
  const tree = result.design.sizes[size]
  if (tree !== undefined) walk(tree, (n) => out.push(n))
  return out
}
function controlsIn(result: DeviceDesignResult, size: WidgetSizeClass): WidgetControl[] {
  const out: WidgetControl[] = []
  for (const node of nodesOf(result, size)) {
    if (node.kind !== 'controls') continue
    const control = result.controls[node.bind.replace('controls.', '')]
    if (control !== undefined) out.push(control)
  }
  return out
}

const text = (t: string) => ({ key: 'k', params: {}, text: t })

function fixtureDesign(label: string): {
  readonly result: DeviceDesignResult
  readonly detail: DeviceDetail
} {
  const f = TILE_FIXTURES.find((x) => x.label === label)
  if (f === undefined) throw new Error(`fixture ${label}`)
  const model = buildFixture(f)
  const tile = resolveDeviceTile(projectDeviceTile(model, ctx), lookup)
  const detail = projectDeviceDetail(model, tile, lookup)
  return {
    detail,
    result: projectDeviceDesign({ deviceId: 7, detail, wired: wiredAll, partIds: [], lookup }),
  }
}

/** A detail with a given tile kind / secondary list and no rows: the stepper cases. */
function synthetic(
  kind: TileKind,
  secondary: DeviceDetail['tile']['secondary'],
  headlineValue: boolean,
  rows: readonly DetailRow[] = [],
): DeviceDesignResult {
  const { detail } = fixtureDesign('light on')
  return projectDeviceDesign({
    deviceId: 7,
    detail: {
      ...detail,
      tile: {
        ...detail.tile,
        kind,
        role: kind === 'control' ? 'number' : kind,
        secondary,
        value: headlineValue ? text('21') : null,
      },
      rows,
    },
    wired: wiredAll,
    partIds: [],
    lookup,
  })
}

describe('the slider control carries buttonStep', () => {
  const slider = {
    kind: 'slider',
    min: 0,
    max: 100,
    step: 1,
    unit: '%',
    command: { ref: { kind: 'device', deviceId: 7 }, action: 'setLevel' },
  }
  it('is optional and positive', () => {
    expect(WidgetControlSchema.safeParse(slider).success).toBe(true)
    expect(WidgetControlSchema.safeParse({ ...slider, buttonStep: 10 }).success).toBe(true)
    expect(WidgetControlSchema.safeParse({ ...slider, buttonStep: 0 }).success).toBe(false)
  })
})

describe('steppers: the slider in Row, S and M', () => {
  it('a light level slider is in S, M, L and Row with buttonStep 10', () => {
    const { result } = fixtureDesign('light on')
    const level = result.controls['extra.level']
    expect(level).toMatchObject({ kind: 'slider', step: 1, buttonStep: 10 })
    for (const size of SIZES)
      expect(
        controlsIn(result, size).some((c) => c.kind === 'slider'),
        size,
      ).toBe(true)
  })

  it('a cover position slider has buttonStep 10', () => {
    const { result } = fixtureDesign('cover shutter partial')
    expect(result.controls['extra.position']).toMatchObject({ kind: 'slider', buttonStep: 10 })
  })

  it('a fan speed and a setpoint carry no buttonStep (their own step)', () => {
    const fan = synthetic('fan', [{ type: 'speed', value: 50, steps: 4 }], false)
    expect(fan.controls['extra.speed']).toMatchObject({ kind: 'slider', step: 25 })
    expect(fan.controls['extra.speed']).not.toHaveProperty('buttonStep')
    const heater = synthetic(
      'heater',
      [{ type: 'setpoint', value: 20, unit: '°C', min: 5, max: 30, step: 0.5 }],
      true,
    )
    expect(heater.controls['extra.setpoint']).toMatchObject({ kind: 'slider', step: 0.5 })
    expect(heater.controls['extra.setpoint']).not.toHaveProperty('buttonStep')
  })

  it('in Row the stepper is the action slot, droppable, and the primary stays keep', () => {
    const { result } = fixtureDesign('light on')
    const row = nodesOf(result, 'row')
    const stepper = row.find((n) => n.kind === 'controls')
    expect(stepper).toMatchObject({ kind: 'controls', slot: 'action' })
    expect(stepper?.priority).toBeGreaterThan(0)
    expect(stepper?.keep).toBeUndefined()
    const primary = row.find((n) => n.kind === 'button')
    expect(primary).toMatchObject({ slot: 'action', keep: true })
  })

  it('in Row the stepper drops before a cover button: its number is higher than any other priority of the row', () => {
    const { result } = fixtureDesign('cover shutter partial')
    const root = result.design.sizes.row
    if (root === undefined) throw new Error('row')
    const stepper = widgetNodeChildren(root).find((n) => n.kind === 'controls')
    expect(stepper?.priority).toBeDefined()
    for (const child of widgetNodeChildren(root))
      if (child !== stepper && child.priority !== undefined)
        expect(child.priority).toBeLessThan(stepper?.priority ?? 0)
    const buttons = nodesOf(result, 'row').filter((n) => n.kind === 'button' && n.keep === true)
    expect(buttons.length).toBe(3)
  })

  it('a view-only caller gets no stepper', () => {
    const { detail } = fixtureDesign('light on')
    const r = projectDeviceDesign({
      deviceId: 7,
      detail,
      wired: wiredAll,
      partIds: [],
      lookup,
      canActuate: false,
    })
    for (const size of SIZES) expect(controlsIn(r, size)).toEqual([])
  })
})

describe('the level reading segment', () => {
  const segment = (result: DeviceDesignResult, size: WidgetSizeClass): WidgetNode | undefined =>
    nodesOf(result, size).find((n) => n.kind === 'value' && n.bind === 'tile.secondary.level.value')

  it('Row and S bind it with its unit after the state text, with a priority', () => {
    const { result } = fixtureDesign('light on')
    for (const size of ['s', 'row'] as const) {
      const seg = segment(result, size)
      expect(seg, size).toMatchObject({ kind: 'value', unit: '%' })
      expect(seg?.priority, size).toBeGreaterThan(0)
      const flat = nodesOf(result, size)
      const state = flat.findIndex((n) => n.kind === 'text' && n.bind === 'tile.stateText')
      expect(state, size).toBeGreaterThanOrEqual(0)
      expect(
        flat.findIndex((n) => n === seg),
        size,
      ).toBeGreaterThan(state)
    }
  })

  it('a setpoint reading carries the setpoint unit when the headline is the state', () => {
    const r = synthetic(
      'heater',
      [{ type: 'setpoint', value: 20, unit: '°C', min: 5, max: 30, step: 0.5 }],
      false,
    )
    expect(segment({ ...r }, 'row')).toBeUndefined()
    const sp = nodesOf(r, 'row').find(
      (n) => n.kind === 'value' && n.bind === 'tile.secondary.setpoint.value',
    )
    expect(sp).toMatchObject({ unit: '°C' })
  })

  it('only when the headline is the state: a value headline draws none', () => {
    const r = synthetic('heater', [{ type: 'level', value: 4, step: 1 }], true)
    for (const size of ['s', 'row'] as const)
      expect(
        nodesOf(r, size).some((n) => 'bind' in n && n.bind === 'tile.secondary.level.value'),
        size,
      ).toBe(false)
  })

  it('a device with no such secondary draws none', () => {
    const r = fixtureDesign('lock locked').result
    for (const size of SIZES)
      expect(
        nodesOf(r, size).some(
          (n) => 'bind' in n && typeof n.bind === 'string' && n.bind.startsWith('tile.secondary.'),
        ),
        size,
      ).toBe(false)
  })
})

describe('M carries up to six groups after the extras', () => {
  it('every wired group (up to 6) is in M, with a priority above the extras', () => {
    const result = projectDeviceDesign({
      deviceId: 7,
      detail: {
        ...fixtureDesign('weather station').detail,
        tile: {
          ...fixtureDesign('weather station').detail.tile,
          kind: 'weather',
          role: 'station',
        },
      },
      wired: wiredAll,
      partIds: [],
      lookup,
    })
    const spec = levelSpecOf('weather', 'station')
    const wantedGroups = Math.min(6, spec?.groups.length ?? 0)
    const root = result.design.sizes.m
    if (root === undefined) throw new Error('m')
    const droppable = widgetNodeChildren(root).filter((n) => n.priority !== undefined)
    expect(wantedGroups).toBeGreaterThan(1)
    expect(droppable.length).toBe(wantedGroups)
    const priorities = droppable.map((n) => n.priority ?? 0)
    expect(priorities).toEqual([...priorities].sort((a, b) => a - b))
    expect(new Set(priorities).size).toBe(priorities.length)
    expect(nodesOf(result, 'm').length).toBeLessThanOrEqual(WIDGET_MAX_NODES)
    expect(WidgetDesignSchema.safeParse(result.design).success).toBe(true)
  })

  it('M groups come after M extras in priority', () => {
    const { result } = fixtureDesign('light on')
    const root = result.design.sizes.m
    if (root === undefined) throw new Error('m')
    const kids = widgetNodeChildren(root)
    const extras = kids.filter((n) => n.kind === 'controls').map((n) => n.priority ?? 0)
    const groups = kids.filter((n) => n.kind !== 'controls' && n.priority !== undefined)
    for (const g of groups) for (const e of extras) expect(g.priority ?? 0).toBeGreaterThan(e)
  })
})

describe('a UV index prints no unit word', () => {
  it('the uv source carries no format.unit; a percent reading still does', () => {
    const r = projectDeviceDesign({
      deviceId: 7,
      detail: fixtureDesign('weather station').detail,
      wired: wiredAll,
      partIds: [],
      lookup,
    })
    const l = r.design.sources.find((s) => s.key === 'uv')
    if (l === undefined || l.kind !== 'device') throw new Error('uv source')
    expect(l.format?.unit).toBeUndefined()
    const humidity = r.design.sources.find((s) => s.key === 'humidity')
    if (humidity !== undefined && humidity.kind === 'device')
      expect(humidity.format?.unit).toBe('%')
  })
})

describe('every control the projection emits resolves through the real resolver', () => {
  it('toggle / chips / buttons / sliders / stepper of every fixture, at every size, give a call', () => {
    const seen = new Set<string>()
    let resolved = 0
    for (const f of TILE_FIXTURES) {
      const model = buildFixture(f)
      const tile = resolveDeviceTile(projectDeviceTile(model, ctx), lookup)
      const detail = projectDeviceDetail(model, tile, lookup)
      const identity = tileIdentityOf(f.type, f.role)
      // As is, and re-kinded as a `control` whose level spec draws every detail row: the controls of
      // a humidifier (toggle, slider) are emitted only by a kind whose spec names `rows`.
      for (const shown of [
        detail,
        { ...detail, tile: { ...detail.tile, kind: 'control' as const, role: 'number' } },
      ]) {
        const result = projectDeviceDesign({
          deviceId: 7,
          detail: shown,
          wired: wiredAll,
          partIds: [],
          lookup,
        })
        const check = (
          command: {
            action: string
            operand?: { kind: string; value?: number | string }
          },
          value: number | string | undefined,
          where: string,
        ): void => {
          resolved += 1
          const r = command.action.startsWith('control:')
            ? resolveControlCall(model, command.action.slice('control:'.length), value)
            : resolveTileCall(
                model,
                identity,
                // the tile action ids the design emits are exactly the tile's own value actions
                command.action === 'setLevel' ||
                  command.action === 'setSpeed' ||
                  command.action === 'setPosition' ||
                  command.action === 'setSetpoint' ||
                  command.action === 'setMode'
                  ? command.action
                  : 'lock',
                value,
              )
          expect(
            r.ok ? 'ok' : r.reason,
            `${f.label} ${where} ${command.action} ${String(value)}`,
          ).toBe('ok')
        }
        const operandValue = (operand: { kind: string; value?: number | string } | undefined) =>
          operand === undefined || operand.kind === 'none' ? undefined : operand.value
        for (const size of SIZES) {
          for (const control of controlsIn(result, size)) {
            seen.add(control.kind)
            if (control.kind === 'slider') {
              const stepTo = control.buttonStep ?? control.step
              for (const v of [
                control.min,
                Math.min(control.max, control.min + stepTo),
                control.max,
              ])
                check(control.command, v, `${size} slider`)
            } else if (control.kind === 'buttons') {
              for (const b of control.buttons)
                if (b.command !== undefined) {
                  seen.add(`buttons:${b.command.operand?.kind ?? 'none'}`)
                  check(b.command, operandValue(b.command.operand), `${size} button`)
                }
            } else if (control.kind === 'chips') {
              for (const c of control.chips)
                if (c.command !== undefined)
                  check(c.command, operandValue(c.command.operand), `${size} chip`)
            }
          }
          for (const node of nodesOf(result, size)) {
            if (
              node.kind !== 'button' ||
              node.bind === undefined ||
              !node.bind.startsWith('commands.')
            )
              continue
            const command = result.commands[node.bind.replace('commands.', '')]
            if (command !== undefined && command.action.startsWith('control:'))
              check(command, undefined, `${size} action button`)
          }
        }
      }
    }
    expect(resolved).toBeGreaterThan(0)
    expect(seen.has('slider')).toBe(true)
    expect(seen.has('buttons:text')).toBe(true)
    expect(seen.has('chips')).toBe(true)
  })
})

describe('a detail-row toggle keeps its own name', () => {
  const toggleRow = (id: string, name: string): DetailRow => ({
    id: `r-${id}`,
    icon: 'sliders-horizontal',
    label: null,
    status: null,
    pills: [],
    controls: [{ kind: 'toggle', id, label: text(name), on: null }],
  })

  it('two toggles show both names, each in the same row as its own On / Off pair', () => {
    const result = synthetic('control', [], false, [
      toggleRow('a', 'Pump'),
      toggleRow('b', 'Valve'),
    ])
    for (const size of ['m', 'l'] as const) {
      const root = result.design.sizes[size]
      if (root === undefined) throw new Error(size)
      const pairs = widgetNodeChildren(root).filter((n) =>
        widgetNodeChildren(n).some((c) => c.kind === 'controls'),
      )
      const names = pairs.map((p) =>
        widgetNodeChildren(p)
          .filter((c) => c.kind === 'text')
          .map((c) => (c.kind === 'text' ? c.text : undefined)),
      )
      expect(names, size).toEqual([['Pump'], ['Valve']])
      expect(nodesOf(result, size).length).toBeLessThanOrEqual(WIDGET_MAX_NODES)
      expect(WidgetDesignSchema.safeParse(result.design).success).toBe(true)
    }
  })
})

describe('Row segment priorities', () => {
  it('shift only when a level reading is there', () => {
    const rowPriorities = (secondary: DeviceDetail['tile']['secondary']): number[] => {
      const r = synthetic('light', secondary, false)
      return nodesOf(r, 'row')
        .filter((n) => n.kind === 'value' && n.priority !== undefined && n.slot === undefined)
        .map((n) => n.priority ?? 0)
    }
    const without = rowPriorities([])
    const withLevel = rowPriorities([{ type: 'level', value: 1, step: 1 }])
    expect(without[0]).toBe(1)
    expect(withLevel.slice(0, 2)).toEqual([1, 2])
  })
})
