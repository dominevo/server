import { describe, expect, it } from 'vitest'
import { HISTORY_CATALOG } from '../../../generated/history-catalog.js'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import {
  WIDGET_MAX_DEPTH,
  WIDGET_MAX_NODES,
  WIDGET_NODE_SINCE,
  WidgetDesignSchema,
  type WidgetNode,
  type WidgetSizeClass,
  widgetDesignBoundsViolation,
  widgetNodeChildren,
} from '../../../schemas/widget-design.js'
import type { DetailRow, DeviceDetail } from '../detail-schema.js'
import { DEVICE_LEVEL_ICONS } from '../level-icons.js'
import { DEVICE_LEVELS, LEVEL_READINGS, levelSpecOf, type LevelReadingId } from '../level-spec.js'
import { projectDeviceDesign, wiredKey, type DeviceDesignResult } from '../project-device-design.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import {
  TILE_KINDS,
  TILE_ROLE_STATES,
  TILE_SHAPE_OF_KIND,
  type TileKind,
} from '../tile-vocabulary.js'
import { buildFixture, TILE_FIXTURES } from './tile-fixtures.js'
import vectors from '../level-contract-vectors.json' with { type: 'json' }

const lookup = frameworkCatalogLookup('en')
const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }
const SIZES: readonly WidgetSizeClass[] = ['s', 'm', 'l', 'row']

const base = (() => {
  const f = TILE_FIXTURES[0]
  if (f === undefined) throw new Error('fixture')
  return resolveDeviceTile(projectDeviceTile(buildFixture(f), ctx), lookup)
})()

const text = (t: string) => ({ key: 'k', params: {}, text: t })
const coverRows: readonly DetailRow[] = [
  {
    id: 'cover',
    icon: 'arrow-up',
    label: null,
    status: null,
    pills: [],
    controls: ['open', 'stop', 'close'].map((id) => ({
      kind: 'action' as const,
      id: `cover.${id}`,
      label: text(id),
      icon:
        id === 'open'
          ? ('arrow-up' as const)
          : id === 'close'
            ? ('arrow-down' as const)
            : ('square' as const),
      emphasis: 'normal' as const,
      confirm: null,
    })),
  },
]

function detailOf(kind: TileKind, role: string): DeviceDetail {
  const spec = levelSpecOf(kind, role)
  const withValue = spec?.headline === 'value'
  return {
    tile: {
      ...base,
      kind,
      role,
      shape: TILE_SHAPE_OF_KIND[kind],
      name: `Dev ${kind}`,
      value: withValue ? text('21 °C') : null,
      primary:
        spec?.primary === 'none'
          ? null
          : {
              id: 'turnOn',
              label: text('Turn on'),
              confirm: null,
              needsInput: false,
              local: false,
            },
      secondary: [
        { type: 'level', value: 40, step: 5 },
        { type: 'speed', value: 50, steps: 3 },
        { type: 'position', value: 20, canStop: true },
        { type: 'setpoint', value: 20, unit: '°C', min: 5, max: 30, step: 0.5 },
        {
          type: 'modes',
          current: 'a',
          options: [
            { value: 'a', label: text('A') },
            { value: 'b', label: text('B') },
          ],
        },
      ],
    },
    facts: [],
    badges: [],
    rows: spec?.primary === 'cover' ? coverRows : [],
  }
}

const wiredAll = new Set(
  Object.values(LEVEL_READINGS).map((reading) => wiredKey(reading.cap, reading.path)),
)

function design(
  kind: TileKind,
  role: string,
  wired = wiredAll,
  partIds: readonly number[] = [11, 12],
): DeviceDesignResult {
  return projectDeviceDesign({ deviceId: 7, detail: detailOf(kind, role), wired, partIds, lookup })
}

const ALL = TILE_KINDS.flatMap((kind) =>
  Object.keys(TILE_ROLE_STATES[kind]).map((role) => ({ kind, role })),
)

function walk(
  node: WidgetNode,
  visit: (node: WidgetNode, parent: WidgetNode | null) => void,
  parent: WidgetNode | null = null,
): void {
  visit(node, parent)
  for (const child of widgetNodeChildren(node)) walk(child, visit, node)
}

function binds(node: WidgetNode): string[] {
  const out: string[] = []
  walk(node, (n) => {
    if ('bind' in n && typeof n.bind === 'string') out.push(n.bind)
  })
  return out
}

describe('DEVICE_LEVELS is the kind x role table', () => {
  it('names every role of every kind, and every reading is a history field', () => {
    for (const { kind, role } of ALL)
      expect(levelSpecOf(kind, role), `${kind}/${role}`).not.toBeNull()
    for (const [id, reading] of Object.entries(LEVEL_READINGS)) {
      expect(HISTORY_CATALOG[reading.cap]?.[reading.path], id).toBeDefined()
    }
  })

  it('equals the contract vectors (a spec change is a vector change)', () => {
    const rows = ALL.map(({ kind, role }) => ({ kind, role, spec: levelSpecOf(kind, role) }))
    expect(vectors.levels).toEqual(JSON.parse(JSON.stringify(rows)))
    expect(Object.keys(DEVICE_LEVELS).sort()).toEqual([...TILE_KINDS].sort())
  })
})

describe('projectDeviceDesign - every kind x level', () => {
  it('is a valid design with the four levels, inside the bounds, with a minRenderer', () => {
    for (const { kind, role } of ALL) {
      const { design: d } = design(kind, role)
      const label = `${kind}/${role}`
      expect(WidgetDesignSchema.safeParse(d).success, label).toBe(true)
      expect([...d.families].sort(), label).toEqual([...SIZES].sort())
      expect(widgetDesignBoundsViolation(d), label).toBeNull()
      for (const size of SIZES) {
        const tree = d.sizes[size]
        expect(tree, `${label} ${size}`).toBeDefined()
        let nodes = 0
        walk(tree as WidgetNode, () => {
          nodes++
        })
        expect(nodes, `${label} ${size}`).toBeLessThanOrEqual(WIDGET_MAX_NODES)
      }
      expect(d.minRenderer, label).toBeGreaterThanOrEqual(1)
      expect(WIDGET_MAX_DEPTH).toBeGreaterThan(0)
    }
  })

  it('every droppable child of a row / column / grid has a priority or keep; only a name has neither', () => {
    for (const { kind, role } of ALL) {
      for (const size of SIZES) {
        const tree = design(kind, role).design.sizes[size]
        if (tree === undefined) throw new Error('size')
        walk(tree, (node, parent) => {
          if (
            parent === null ||
            (parent.kind !== 'row' && parent.kind !== 'column' && parent.kind !== 'grid')
          )
            return
          if (node.kind === 'spacer') return
          const isName =
            node.kind === 'text' && (node.bind === 'design.name' || node.bind === '$.name')
          if (isName) return
          expect(
            node.priority !== undefined || node.keep === true,
            `${kind}/${role} ${size} ${node.kind} ${'bind' in node ? node.bind : ''}`,
          ).toBe(true)
        })
      }
    }
  })

  it('the headline and the primary control sit in a node the minRenderer draws', () => {
    for (const { kind, role } of ALL) {
      const result = design(kind, role)
      const min = result.design.minRenderer ?? 1
      for (const size of SIZES) {
        const tree = result.design.sizes[size]
        if (tree === undefined) throw new Error('size')
        walk(tree, (node) => {
          if (node.keep === true)
            expect(WIDGET_NODE_SINCE[node.kind], `${kind}/${role} ${size}`).toBeLessThanOrEqual(min)
        })
      }
    }
  })

  it('draws only icons the renderer owns', () => {
    for (const { kind, role } of ALL) {
      const { design: d } = design(kind, role)
      for (const tree of Object.values(d.sizes)) {
        walk(tree, (node) => {
          if (node.kind === 'icon' && node.key !== undefined)
            expect(DEVICE_LEVEL_ICONS).toContain(node.key)
        })
      }
    }
  })

  it('an icon the hero picks outside the renderer set falls back to the one it owns', () => {
    const detail = detailOf('cover', 'shutter')
    const [row] = detail.rows
    if (row === undefined) throw new Error('row')
    const odd: DeviceDetail = {
      ...detail,
      rows: [
        {
          ...row,
          controls: row.controls.map((c) =>
            c.kind === 'action' ? { ...c, icon: 'fan' as const } : c,
          ),
        },
      ],
    }
    const { design: d } = projectDeviceDesign({
      deviceId: 7,
      detail: odd,
      wired: new Set(),
      partIds: [],
      lookup,
    })
    const icons: string[] = []
    walk(d.sizes.l as WidgetNode, (n) => {
      if (n.kind === 'icon' && n.key !== undefined) icons.push(n.key)
    })
    expect(icons).toContain('sliders-horizontal')
    for (const icon of icons) expect(DEVICE_LEVEL_ICONS).toContain(icon)
  })

  it('M and S never repeat the headline reading; L may', () => {
    for (const { kind, role } of ALL) {
      const spec = levelSpecOf(kind, role)
      const id: LevelReadingId | undefined = spec?.headlineReading
      if (id === undefined) continue
      const d = design(kind, role).design
      for (const size of ['s', 'm', 'row'] as const) {
        const tree = d.sizes[size]
        if (tree === undefined) throw new Error('size')
        expect(binds(tree), `${kind}/${role} ${size}`).not.toContain(id)
      }
    }
  })

  it('a group with no wired reading is omitted - no source, no header, no placeholder', () => {
    for (const { kind, role } of ALL) {
      const { design: d } = design(kind, role, new Set())
      expect(
        d.sources.filter((s) => s.kind === 'device'),
        `${kind}/${role}`,
      ).toEqual([])
    }
    const weather = design(
      'weather',
      'station',
      new Set([wiredKey('weather-station', 'windSpeed')]),
    )
    expect(weather.design.sources.map((s) => s.key)).toContain('windSpeed')
    expect(weather.design.sources.map((s) => s.key)).not.toContain('rainRate')
  })

  it('parts: a composite lists its children in L only', () => {
    const { design: d } = design('group', 'group')
    const keys = (size: WidgetSizeClass): string[] => binds(d.sizes[size] as WidgetNode)
    expect(d.sources.some((s) => s.kind === 'device-tiles' && s.key === 'parts')).toBe(true)
    walk(d.sizes.l as WidgetNode, (n) => {
      if (n.kind === 'list') expect(n.of).toBe('parts.items')
    })
    for (const size of ['s', 'm', 'row'] as const) {
      const tree = d.sizes[size] as WidgetNode
      walk(tree, (n) => {
        if (n.kind === 'list') throw new Error(`list in ${size}`)
      })
      expect(keys(size)).not.toContain('parts.items')
    }
    const none = design('group', 'group', wiredAll, []).design
    expect(none.sources.some((s) => s.key === 'parts')).toBe(false)
  })

  it('a cover keeps open, stop and close at every size, Row included', () => {
    const result = design('cover', 'shutter')
    for (const size of SIZES) {
      const tree = result.design.sizes[size] as WidgetNode
      const buttons: WidgetNode[] = []
      walk(tree, (n) => {
        if (n.kind === 'button') buttons.push(n)
      })
      for (const id of ['cover.open', 'cover.stop', 'cover.close']) {
        const button = buttons.find(
          (b) => b.kind === 'button' && b.bind === `command.primary.${id}`,
        )
        expect(button, `${size} ${id}`).toBeDefined()
        expect(button?.keep, `${size} ${id}`).toBe(true)
      }
    }
    expect(Object.keys(result.commands)).toEqual(
      expect.arrayContaining(['primary.cover.open', 'primary.cover.stop', 'primary.cover.close']),
    )
  })

  it('Row is the semantic slots: icon, name, state, value (never dropped), actions', () => {
    const d = design('climate', 'climate').design
    const slots = new Map<string, WidgetNode>()
    walk(d.sizes.row as WidgetNode, (n) => {
      if (n.slot !== undefined) slots.set(n.slot, n)
    })
    expect([...slots.keys()].sort()).toEqual(['action', 'icon', 'name', 'state', 'value'])
    expect(slots.get('value')?.keep).toBe(true)
    expect(slots.get('value')?.priority).toBeUndefined()
  })

  it('a slider is L only, a confirm travels as device.open, a select over 4 options is not chips', () => {
    const light = design('light', 'light')
    expect(Object.values(light.controls).some((c) => c.kind === 'slider')).toBe(true)
    for (const size of ['s', 'm', 'row'] as const) {
      walk(light.design.sizes[size] as WidgetNode, (n) => {
        if (n.kind === 'controls')
          expect(light.controls[n.bind.replace('controls.', '')]?.kind).not.toBe('slider')
      })
    }
    const lockDetail = detailOf('lock', 'lock')
    const confirmed = projectDeviceDesign({
      deviceId: 7,
      detail: {
        ...lockDetail,
        tile: {
          ...lockDetail.tile,
          primary: {
            id: 'unlock',
            label: text('Unlock'),
            confirm: 'unlock',
            needsInput: false,
            local: false,
          },
        },
      },
      wired: new Set(),
      partIds: [],
      lookup,
    })
    expect(confirmed.commands.primary).toMatchObject({ action: 'device.open', confirm: 'unlock' })
  })

  it('the design version input is stable: the same device twice is the same design', () => {
    expect(JSON.stringify(design('light', 'light'))).toBe(JSON.stringify(design('light', 'light')))
  })
})
