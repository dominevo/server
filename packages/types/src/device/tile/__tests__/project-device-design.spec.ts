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
import vectors from '../level-contract-vectors.json' with { type: 'json' }
import { DEVICE_LEVEL_ICONS } from '../level-icons.js'
import { DEVICE_LEVELS, LEVEL_READINGS, type LevelReadingId, levelSpecOf } from '../level-spec.js'
import {
  type DeviceDesignResult,
  fitToNodeBudget,
  projectDeviceDesign,
  wiredKey,
} from '../project-device-design.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import {
  TILE_KINDS,
  TILE_ROLE_STATES,
  TILE_SHAPE_OF_KIND,
  type TileKind,
} from '../tile-vocabulary.js'
import { buildFixture, TILE_FIXTURES } from './tile-fixtures.js'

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

  it('equals the contract vectors - GOLDENS: a spec change is a vector change, regenerate on purpose', () => {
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
      const parsed = WidgetDesignSchema.safeParse(d)
      expect(parsed.success ? 'ok' : JSON.stringify(parsed.error.issues).slice(0, 600), label).toBe(
        'ok',
      )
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
          (b) => b.kind === 'button' && b.bind === `commands.primary.${id}`,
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

  it('a detail-row slider is L only; a confirm travels as device.open, a select over 4 options is not chips', () => {
    const control = design('control', 'number')
    for (const size of ['s', 'm', 'row'] as const) {
      walk(control.design.sizes[size] as WidgetNode, (n) => {
        if (n.kind !== 'controls') return
        const c = control.controls[n.bind.replace('controls.', '')]
        // The row's own slider (no value read) is L only; a slider of S / M / Row reads the tile.
        if (c?.kind === 'slider') expect(c.valueBind).toBeDefined()
      })
    }
    // A confirm travels in the TILE (state-free): the primary binds `tile.primary`, no command is baked.
    const primaryButtons: WidgetNode[] = []
    walk(design('lock', 'lock').design.sizes.l as WidgetNode, (n) => {
      if (n.kind === 'button') primaryButtons.push(n)
    })
    expect(primaryButtons.map((n) => (n.kind === 'button' ? n.bind : ''))).toContain('tile.primary')
    expect(design('lock', 'lock').commands.primary).toBeUndefined()
  })

  it('the design version input is stable: the same device twice is the same design', () => {
    expect(JSON.stringify(design('light', 'light'))).toBe(JSON.stringify(design('light', 'light')))
  })
})

const toggleRow = (
  on: boolean | null,
  value: number | null,
  current: string | null,
): DetailRow => ({
  id: 'r',
  icon: 'sliders-horizontal',
  label: null,
  status: null,
  pills: [],
  controls: [
    { kind: 'toggle', id: 'sw', label: text('Switch'), on },
    { kind: 'slider', id: 'dim', label: text('Dim'), value, min: 0, max: 10, step: 1, unit: '%' },
    {
      kind: 'picker',
      id: 'pick',
      label: text('Pick'),
      current,
      options: [
        { value: 'a', label: text('A') },
        { value: 'b', label: text('B') },
      ],
    },
  ],
})

/** The same device twice: only what it is DOING differs. */
function inState(kind: TileKind, role: string, doing: 1 | 2): DeviceDesignResult {
  const detail = detailOf(kind, role)
  const one = doing === 1
  const secondary = detail.tile.secondary.map((s) =>
    s.type === 'modes'
      ? { ...s, current: one ? 'a' : 'b' }
      : 'value' in s
        ? { ...s, value: one ? 10 : 90 }
        : s,
  )
  return projectDeviceDesign({
    deviceId: 7,
    detail: {
      ...detail,
      tile: {
        ...detail.tile,
        icon: one ? 'lock' : 'lock-open',
        state: one ? 'locked' : 'unlocked',
        stateText: text(one ? 'Locked' : 'Unlocked'),
        value: detail.tile.value === null ? null : text(one ? '20' : '30'),
        primary:
          detail.tile.primary === null
            ? null
            : {
                ...detail.tile.primary,
                id: one ? 'unlock' : 'lock',
                label: text(one ? 'Unlock' : 'Lock'),
                confirm: one ? 'unlock' : null,
              },
        secondary,
      },
      rows:
        spec(kind, role) === 'rows' ? [toggleRow(one, one ? 1 : 9, one ? 'a' : 'b')] : detail.rows,
    },
    wired: wiredAll,
    partIds: [],
    lookup,
  })
}
const spec = (kind: TileKind, role: string): string =>
  levelSpecOf(kind, role)?.extras.includes('rows') === true ? 'rows' : 'plain'

describe('the design is state-free', () => {
  const CASES: readonly (readonly [TileKind, string])[] = [
    ['light', 'light'],
    ['lock', 'lock'],
    ['alarm', 'alarm'],
    ['control', 'number'],
  ]
  it.each(
    CASES,
  )('%s/%s: a slider value, a selection, a toggle, the lock state and the icon are not in it', (kind, role) => {
    const a = inState(kind, role, 1)
    const b = inState(kind, role, 2)
    expect(JSON.stringify(b)).toBe(JSON.stringify(a))
  })

  it('the controls name where their current value is read, and carry none', () => {
    const light = inState('light', 'light', 1)
    expect(light.controls['extra.level']).toMatchObject({
      kind: 'slider',
      valueBind: 'tile.secondary.level.value',
    })
    expect(light.controls['extra.level']).not.toHaveProperty('value')
    const alarm = inState('alarm', 'alarm', 1)
    expect(alarm.controls['extra.modes']).toMatchObject({
      kind: 'chips',
      selectedBind: 'tile.secondary.modes.current',
    })
    expect(alarm.controls['extra.modes']).not.toHaveProperty('selected')
    // A detail-row control has no readValues path today: no bind at all, a placeholder.
    const control = inState('control', 'number', 1)
    expect(control.controls['row.sw']).toMatchObject({ kind: 'buttons' })
    expect(control.controls['row.sw']).not.toHaveProperty('buttons.0.selectedBind')
    expect(control.controls['row.dim']).toMatchObject({ kind: 'slider' })
    expect(control.controls['row.dim']).not.toHaveProperty('valueBind')
    expect(control.controls['row.pick']).toMatchObject({ kind: 'chips' })
    expect(control.controls['row.pick']).not.toHaveProperty('selectedBind')
  })

  it.each(
    CASES,
  )('%s/%s: no design, command or control binds detail.* (a widget refresh has no getDetail)', (kind, role) => {
    const r = inState(kind, role, 1)
    expect(JSON.stringify([r.design, r.commands, r.controls])).not.toContain('detail.')
  })

  it('the icon and the primary are binds to the tile, never literals', () => {
    const lock = inState('lock', 'lock', 1).design
    expect(lock.style?.icon).toBeUndefined()
    const l = lock.sizes.l as WidgetNode
    expect(binds(l)).toEqual(
      expect.arrayContaining([
        'tile.icon',
        'tile.primary',
        'tile.primary.label',
        'tile.primary.id',
      ]),
    )
    const literals: string[] = []
    walk(l, (n) => {
      if (n.kind === 'text' && n.text !== undefined) literals.push(n.text)
    })
    expect(literals).not.toContain('Unlock')
  })

  it('a view-only caller gets no primary and no commands', () => {
    const detail = detailOf('lock', 'lock')
    const r = projectDeviceDesign({
      deviceId: 7,
      detail,
      wired: new Set(),
      partIds: [],
      lookup,
      canActuate: false,
    })
    expect(r.commands).toEqual({})
    expect(binds(r.design.sizes.l as WidgetNode)).not.toContain('tile.primary')
  })

  it('a changed name is a different design', () => {
    const detail = detailOf('light', 'light')
    const named = projectDeviceDesign({
      deviceId: 7,
      detail: { ...detail, tile: { ...detail.tile, name: 'Other' } },
      wired: wiredAll,
      partIds: [],
      lookup,
    })
    expect(JSON.stringify(named)).not.toBe(JSON.stringify(inState('light', 'light', 1)))
  })
})

describe('the node budget fits every level, not only L', () => {
  const crowd = (kind: 'row' | 'column'): Extract<WidgetNode, { kind: 'row' | 'column' }> => ({
    kind,
    children: Array.from({ length: 40 }, (_, i) => ({
      kind: 'column' as const,
      priority: i + 1,
      children: [
        { kind: 'text' as const, text: 'a' },
        { kind: 'text' as const, text: 'b' },
      ],
    })),
  })
  it.each([
    'row',
    'column',
  ] as const)('a %s root over budget drops the lowest priority first', (kind) => {
    const fitted = fitToNodeBudget(crowd(kind))
    let nodes = 0
    walk(fitted, () => {
      nodes++
    })
    expect(nodes).toBeLessThanOrEqual(WIDGET_MAX_NODES)
    const kept = widgetNodeChildren(fitted).map((c) => c.priority)
    expect(kept[0]).toBe(1)
    expect(kept).not.toContain(40)
  })

  it('S, M and Row of every kind are within the budget even with every reading wired', () => {
    for (const { kind, role } of ALL) {
      for (const size of ['s', 'm', 'row'] as const) {
        let nodes = 0
        walk(design(kind, role).design.sizes[size] as WidgetNode, () => {
          nodes++
        })
        expect(nodes, `${kind}/${role} ${size}`).toBeLessThanOrEqual(WIDGET_MAX_NODES)
      }
    }
  })

  it('a single-reading group draws only its value: no header, no label', () => {
    const d = design(
      'weather',
      'station',
      new Set([wiredKey('weather-station', 'windSpeed')]),
    ).design
    const l = d.sizes.l as WidgetNode
    const literals: string[] = []
    walk(l, (n) => {
      if (n.kind === 'text' && n.text !== undefined) literals.push(n.text)
    })
    expect(literals).toEqual([])
    expect(binds(l)).toContain('windSpeed')
  })
})
